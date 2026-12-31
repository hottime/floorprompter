import { useState, useRef, useCallback } from 'react';
import type { ScriptSegment, SupportedLang } from './useScriptMatcher';

export interface CompatibilityIssue {
  type?: 'mic_denied' | 'compat';
  title: string;
  description: string;
  actionLabel: string;
  actionUrl: string;
}

export const buildPlayStoreUrl = (packageId: string) => {
  const isAndroid = typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);
  if (isAndroid) {
    return 'intent://details?id=' + packageId + '#Intent;scheme=market;package=com.android.vending;end';
  }
  return ['https:/', 'google.com', 'store', 'apps', 'details?id=' + packageId].join('/');
};

const getMicPermissionGuide = (isDeniedEvent: boolean): string => {
  const isStandaloneApp =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      document.referrer.startsWith('android-app://'));

  if (isStandaloneApp) {
    return isDeniedEvent
      ? '실시간 음성 추적을 사용하려면 마이크 허용이 필요합니다. [기기 설정 → 앱 → FloorPrompter → 권한 → 마이크 허용]에서 마이크를 켠 뒤 아래 버튼을 눌러주세요.'
      : '실시간 음성 추적을 위해 마이크 권한을 허용해 주세요. [기기 설정 → 앱 → FloorPrompter → 권한 → 마이크 허용]에서 설정할 수 있습니다.';
  }

  return isDeniedEvent
    ? '실시간 음성 추적을 사용하려면 마이크 허용이 필요합니다. 브라우저 주소창 왼쪽 설정(자물쇠/튜닝) 아이콘에서 마이크를 "허용"으로 바꾼 뒤 아래 버튼을 눌러주세요. (앱 실행 시 기기 앱 설정 → 권한)'
    : '실시간 음성 추적을 위해 마이크 권한을 허용해 주세요. 브라우저 주소창 왼쪽 설정(자물쇠/튜닝) 아이콘을 눌러 마이크를 허용할 수 있습니다.';
};

export const PLAY_STORE_CHROME_URL = buildPlayStoreUrl('com.android.chrome');
export const PLAY_STORE_SPEECH_URL = buildPlayStoreUrl('com.google.android.tts');

interface UseSpeechOptions {
  segments: ScriptSegment[];
  lang: SupportedLang;
  setLang: (lang: SupportedLang) => void;
  activeIdRef: React.MutableRefObject<{ activeId: number; subProgress: number }>;
  onSliceReady: (fifoSliceText: string) => void;
  onCompatIssue: (issue: CompatibilityIssue) => void;
}

export function useSpeechRecognition({
  segments,
  lang,
  activeIdRef,
  onSliceReady,
  onCompatIssue,
}: UseSpeechOptions) {
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [lastHeard, setLastHeard] = useState<string>('');
  const [debugSlice, setDebugSlice] = useState<string>('대기 중...');

  const fifoWordsRef = useRef<string[]>([]);
  const recognitionRef = useRef<any>(null);
  const isRecordingRef = useRef<boolean>(false);
  const restartTimerRef = useRef<number | null>(null);
  const watchdogTimerRef = useRef<number | null>(null);

  const onSliceReadyRef = useRef(onSliceReady);
  onSliceReadyRef.current = onSliceReady;

  const clearTimers = () => {
    if (restartTimerRef.current) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (watchdogTimerRef.current) {
      window.clearTimeout(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }
  };

  const destroyCurrentInstance = () => {
    const rec = recognitionRef.current;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.onaudiostart = null;
      try {
        rec.abort();
      } catch {}
      recognitionRef.current = null;
    }
  };

  const stopRecording = useCallback(() => {
    isRecordingRef.current = false;
    setIsRecording(false);
    clearTimers();
    destroyCurrentInstance();
  }, []);

  const clearFifoBuffer = useCallback(() => {
    fifoWordsRef.current = [];
    setDebugSlice('대기 중...');
  }, []);

  const startRecordingWithLang = useCallback(
    (targetLang: SupportedLang) => {
      clearTimers();
      destroyCurrentInstance();

      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

      if (!SpeechRecognition) {
        onCompatIssue({
          type: 'compat',
          title: '음성 인식 엔진 미지원',
          description: '현재 기기에서 Web Speech API를 사용할 수 없습니다.',
          actionLabel: 'Google Play에서 Chrome 설치',
          actionUrl: PLAY_STORE_CHROME_URL,
        });
        return;
      }

      isRecordingRef.current = true;
      setIsRecording(true);
      const shortLabel = targetLang === 'en-US' ? 'EN' : targetLang === 'ja-JP' ? 'JA' : targetLang === 'zh-CN' ? 'ZH' : 'KO';
      setDebugSlice(`[${shortLabel} 듣는 중] ${fifoWordsRef.current.join(' ')}`);

      const checkMicPermission = async (): Promise<'granted' | 'denied' | 'prompt'> => {
        try {
          if (navigator.permissions && navigator.permissions.query) {
            const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
            return status.state;
          }
        } catch {}
        return 'prompt';
      };

      restartTimerRef.current = window.setTimeout(async () => {
        if (!isRecordingRef.current) return;

        const micState = await checkMicPermission();
        if (!isRecordingRef.current) return;

        if (micState === 'denied') {
          stopRecording();
          onCompatIssue({
            type: 'mic_denied',
            title: '마이크 사용 권한이 필요합니다',
            description: getMicPermissionGuide(false),
            actionLabel: '마이크 권한 다시 확인하기',
            actionUrl: '',
          });
          return;
        }

        const recognition = new SpeechRecognition();
        recognition.lang = targetLang;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        let audioStarted = false;
        const isAndroid = /android/i.test(navigator.userAgent);

        if (isAndroid && micState === 'granted') {
          watchdogTimerRef.current = window.setTimeout(() => {
            if (!audioStarted && isRecordingRef.current) {
              stopRecording();
              onCompatIssue({
                type: 'compat',
                title: 'Android 음성 인식 서비스 확인 필요',
                description:
                  '마이크 권한은 허용되어 있으나 Google 음성 인식 엔진이 응답하지 않습니다. Chrome 브라우저를 최신 버전으로 업데이트해 주세요.',
                actionLabel: 'Google Play에서 Chrome 업데이트',
                actionUrl: PLAY_STORE_CHROME_URL,
              });
            }
          }, 8000);
        }

        recognition.onaudiostart = () => {
          audioStarted = true;
          if (watchdogTimerRef.current) {
            window.clearTimeout(watchdogTimerRef.current);
            watchdogTimerRef.current = null;
          }
        };

        recognition.onresult = (event: any) => {
          if (!isRecordingRef.current) return;
          audioStarted = true;
          const totalLen = event.results.length;

          const streamParts: string[] = [];
          const startIdx = Math.max(0, totalLen - 4);
          for (let i = startIdx; i < totalLen; i++) {
            const t = event.results[i][0]?.transcript;
            if (t && t.trim()) streamParts.push(t.trim());
          }

          const allWords = streamParts
            .join(' ')
            .split(/\s+/)
            .filter((w) => w.length > 0);

          const latestOnly = event.results[totalLen - 1][0]?.transcript?.trim() || '';

          if (allWords.length > 0) {
            const fifo6 = allWords.slice(-6);
            fifoWordsRef.current = fifo6;
            const sliceText = fifo6.join(' ');

            setDebugSlice(
              `[${shortLabel} | 문장:${activeIdRef.current.activeId + 1} | ${fifo6.length}/6단어] ${sliceText}`
            );

            setLastHeard(latestOnly || sliceText);
            onSliceReadyRef.current(sliceText);
          }
        };

        recognition.onerror = (event: any) => {
          // 이미 수동 전환 등으로 녹음이 중지된 상태면 뒤늦은 에러를 무시
          if (!isRecordingRef.current) return;

          if (watchdogTimerRef.current) {
            window.clearTimeout(watchdogTimerRef.current);
            watchdogTimerRef.current = null;
          }
          if (event.error === 'not-allowed') {
            stopRecording();
            onCompatIssue({
              type: 'mic_denied',
              title: '마이크 사용 권한이 거부되었습니다',
              description: getMicPermissionGuide(true),
              actionLabel: '마이크 권한 다시 확인하기',
              actionUrl: '',
            });
          } else if (event.error === 'audio-capture') {
            stopRecording();
            onCompatIssue({
              type: 'compat',
              title: '마이크 장치를 찾을 수 없음',
              description:
                '연결된 마이크가 없거나 다른 앱(통화·녹음 등)이 마이크를 사용 중입니다. 마이크 연결 상태를 확인해 주세요.',
              actionLabel: '',
              actionUrl: '',
            });
          } else if (event.error === 'service-not-allowed' || event.error === 'language-not-supported') {
            stopRecording();
            onCompatIssue({
              type: 'compat',
              title: '필수 Google 음성 엔진 설치 필요',
              description:
                '기기에 Google 음성 인식 엔진(Speech Recognition & Synthesis)이 설치되어 있지 않거나 비활성화되어 있습니다.',
              actionLabel: 'Google 음성 엔진 설치하기',
              actionUrl: PLAY_STORE_SPEECH_URL,
            });
          }
        };

        recognition.onend = () => {
          if (isRecordingRef.current && recognitionRef.current === recognition) {
            restartTimerRef.current = window.setTimeout(() => {
              if (isRecordingRef.current && recognitionRef.current === recognition) {
                try {
                  recognition.start();
                } catch {}
              }
            }, 200);
          }
        };

        recognitionRef.current = recognition;
        try {
          recognition.start();
        } catch {
          stopRecording();
        }
      }, 150);
    },
    [activeIdRef, onCompatIssue, stopRecording]
  );

  const toggleRecording = useCallback(() => {
    if (segments.length === 0) return;
    if (isRecording) stopRecording();
    else startRecordingWithLang(lang);
  }, [segments.length, isRecording, stopRecording, startRecordingWithLang, lang]);

  return {
    isRecording,
    lastHeard,
    debugSlice,
    startRecordingWithLang,
    stopRecording,
    toggleRecording,
    clearFifoBuffer,
  };
}
