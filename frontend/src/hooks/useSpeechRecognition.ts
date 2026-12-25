import { useState, useRef, useCallback } from 'react';
import type { ScriptSegment, SupportedLang } from './useScriptMatcher';

export interface CompatibilityIssue {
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

      restartTimerRef.current = window.setTimeout(() => {
        if (!isRecordingRef.current) return;

        const recognition = new SpeechRecognition();
        recognition.lang = targetLang;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        let audioStarted = false;
        const isAndroid = /android/i.test(navigator.userAgent);

        if (isAndroid) {
          watchdogTimerRef.current = window.setTimeout(() => {
            if (!audioStarted && isRecordingRef.current) {
              stopRecording();
              onCompatIssue({
                title: 'Android 음성 인식 서비스 확인 필요',
                description:
                  '현재 기기에서 Google 음성 인식 엔진이 응답하지 않습니다. Chrome 브라우저를 최신 버전으로 업데이트해 주세요.',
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
          audioStarted = true;
          const totalLen = event.results.length;

          // 최근 결과 조각들에서 단어를 추출하여 6단어 FIFO 슬라이딩 윈도우 유지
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
          if (watchdogTimerRef.current) {
            window.clearTimeout(watchdogTimerRef.current);
            watchdogTimerRef.current = null;
          }
          if (event.error === 'not-allowed' || event.error === 'audio-capture') {
            stopRecording();
            alert('마이크 권한이 차단되어 있거나 다른 앱에서 마이크를 사용 중입니다.');
          } else if (event.error === 'service-not-allowed' || event.error === 'language-not-supported') {
            stopRecording();
            onCompatIssue({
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
