import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Mic, MicOff, Upload, FileText, ZoomIn, ZoomOut, PauseCircle, X, Compass, FlipHorizontal, Coffee, Globe, Check, AlertTriangle, ExternalLink
} from 'lucide-react';
import {
  useScriptMatcher,
  detectScriptLanguage,
  type ScriptSegment,
  type SupportedLang,
} from './hooks/useScriptMatcher';
import { parseFileClientSide, parseRawTextToSegments } from './utils/clientParser';

// Google Play 스토어 공식 연결 URL 생성기
const getStoreUrl = (packageId: string) => {
  const isAndroid = /android/i.test(navigator.userAgent);
  return isAndroid
    ? `market://details?id=${packageId}`
    : `https://google.com{packageId}`;
};

const PLAY_STORE_CHROME_URL = getStoreUrl('com.android.chrome');
const PLAY_STORE_SPEECH_URL = getStoreUrl('com.google.android.tts');
const GOOGLE_PLAY_APP_URL = getStoreUrl('kr.timefire.app.floorpromter');

const LANG_OPTIONS: { code: SupportedLang; short: string; name: string }[] = [
  { code: 'ko-KR', short: 'KO', name: '한국어' },
  { code: 'en-US', short: 'EN', name: 'English' },
  { code: 'ja-JP', short: 'JA', name: '日本語' },
  { code: 'zh-CN', short: 'ZH', name: '中文' },
];

interface CompatibilityIssue {
  title: string;
  description: string;
  actionLabel: string;
  actionUrl: string;
}

export default function App() {
  const [segments, setSegments] = useState<ScriptSegment[]>([]);
  const [lang, setLang] = useState<SupportedLang>('ko-KR');
  const [showLangMenu, setShowLangMenu] = useState<boolean>(false);
  const [fontSize, setFontSize] = useState<number>(38);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [lastHeard, setLastHeard] = useState<string>('');
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [showPasteModal, setShowPasteModal] = useState<boolean>(false);
  const [showDonateModal, setShowDonateModal] = useState<boolean>(false);
  const [donateDismissed, setDonateDismissed] = useState<boolean>(false);
  const [qrLoaded, setQrLoaded] = useState<boolean>(true);
  const [rawText, setRawText] = useState<string>('');
  const [isMirrored, setIsMirrored] = useState<boolean>(false);

  const [compatIssue, setCompatIssue] = useState<CompatibilityIssue | null>(null);

  const [isManualScroll, setIsManualScroll] = useState<boolean>(false);
  const manualScrollRef = useRef<boolean>(false);

  const { activeId, subProgress, jumpToSegment, status, matchSpokenText } = useScriptMatcher(segments, lang);

  const activeStateRef = useRef({ activeId: 0, subProgress: 0 });
  useEffect(() => {
    activeStateRef.current = { activeId, subProgress };
  }, [activeId, subProgress]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const spanRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const virtualScrollRef = useRef<number>(0);
  const langMenuRef = useRef<HTMLDivElement | null>(null);

  const recognitionRef = useRef<any>(null);
  const isRecordingRef = useRef<boolean>(false);
  const restartTimerRef = useRef<number | null>(null);
  const engineWatchdogRef = useRef<number | null>(null);

  const matchCallbackRef = useRef(matchSpokenText);
  useEffect(() => {
    matchCallbackRef.current = matchSpokenText;
  }, [matchSpokenText]);

  const totalCount = segments.length;
  const readCount = totalCount > 0 ? activeId + 1 : 0;
  const progressPercent = totalCount > 0 ? Math.round((readCount / totalCount) * 100) : 0;
  const currentLangShort = LANG_OPTIONS.find((l) => l.code === lang)?.short || 'KO';

  // 1. 초기 환경 및 Chrome 버전 정밀 진단
  useEffect(() => {
    const ua = navigator.userAgent;
    const uaLower = ua.toLowerCase();
    const isAndroid = /android/.test(uaLower);
    const isInApp = /kakaotalk|instagram|naver|line|fbav|fban|everytime/.test(uaLower);
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (isInApp) {
      setCompatIssue({
        title: '인앱 브라우저 실행 제한',
        description:
          '카카오톡·네이버 등 내부 브라우저에서는 음성 인식이 차단됩니다. 최신 Chrome 브라우저에서 실행해 주세요.',
        actionLabel: 'Chrome 브라우저 열기 / 업데이트',
        actionUrl: PLAY_STORE_CHROME_URL,
      });
      return;
    }

    const chromeMatch = ua.match(/Chrome\/(\d+)/);
    if (chromeMatch) {
      const chromeMajorVersion = parseInt(chromeMatch[1], 10);
      if (chromeMajorVersion < 120) {
        setCompatIssue({
          title: `Chrome 브라우저 업데이트 필요 (현재 v${chromeMajorVersion})`,
          description:
            '원활한 실시간 음성 인식을 위해 Chrome 120 이상 최신 버전이 필요합니다. Google Play 스토어에서 Chrome을 먼저 업데이트해 주세요.',
          actionLabel: 'Google Play에서 Chrome 업데이트',
          actionUrl: PLAY_STORE_CHROME_URL,
        });
        return;
      }
    }

    if (!SpeechRecognition) {
      setCompatIssue({
        title: '음성 인식 미지원 브라우저',
        description:
          '현재 브라우저는 실시간 음성 인식을 지원하지 않습니다. 최신 Chrome 브라우저를 설치해 주세요.',
        actionLabel: isAndroid ? 'Google Play에서 Chrome 설치' : 'Chrome 다운로드 안내',
        actionUrl: PLAY_STORE_CHROME_URL,
      });
    }
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setShowLangMenu(false);
      }
    };
    if (showLangMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showLangMenu]);

  const engageManualScroll = useCallback(() => {
    if (!manualScrollRef.current) {
      manualScrollRef.current = true;
      setIsManualScroll(true);
    }
  }, []);

  const resumeAutoScroll = useCallback(() => {
    if (containerRef.current) {
      virtualScrollRef.current = containerRef.current.scrollTop;
    }
    manualScrollRef.current = false;
    setIsManualScroll(false);
  }, []);

  const resumeRef = useRef(resumeAutoScroll);
  useEffect(() => {
    resumeRef.current = resumeAutoScroll;
  }, [resumeAutoScroll]);

  const getVisibleSegmentRange = useCallback(() => {
    const container = containerRef.current;
    if (!container || spanRefs.current.length === 0) return { start: 0, end: 0 };

    const containerRect = container.getBoundingClientRect();
    let start = 0;
    let end = segments.length - 1;
    let foundStart = false;

    for (let i = 0; i < spanRefs.current.length; i++) {
      const el = spanRefs.current[i];
      if (!el) continue;
      const rect = el.getBoundingClientRect();

      if (!foundStart && rect.bottom >= containerRect.top) {
        start = i;
        foundStart = true;
      }
      if (rect.top <= containerRect.bottom) {
        end = i;
      } else if (foundStart) {
        break;
      }
    }
    return { start, end };
  }, [segments.length]);

  const visibleRangeRef = useRef(getVisibleSegmentRange);
  useEffect(() => {
    visibleRangeRef.current = getVisibleSegmentRange;
  }, [getVisibleSegmentRange]);

  // 60fps 적응형 스크롤 루프 (화면 상단 2/5 지점 유지)
  useEffect(() => {
    let animationFrameId: number;

    const smoothScrollLoop = () => {
      const container = containerRef.current;
      if (container) {
        if (manualScrollRef.current) {
          virtualScrollRef.current = container.scrollTop;
        } else {
          const { activeId: curId, subProgress: curProg } = activeStateRef.current;
          const activeEl = spanRefs.current[curId];

          if (activeEl) {
            const containerRect = container.getBoundingClientRect();
            const elRect = activeEl.getBoundingClientRect();

            const currentY = elRect.top + elRect.height * curProg;
            const desiredY = containerRect.top + containerRect.height * 0.4;
            const errorPx = currentY - desiredY;

            if (Math.abs(errorPx) > 1) {
              const factor = Math.abs(errorPx) > 100 ? 0.14 : 0.06;
              const step = errorPx * factor;

              const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
              virtualScrollRef.current = Math.min(
                maxScroll,
                Math.max(0, virtualScrollRef.current + step)
              );
              container.scrollTop = Math.round(virtualScrollRef.current);
            }
          }
        }
      }
      animationFrameId = requestAnimationFrame(smoothScrollLoop);
    };

    animationFrameId = requestAnimationFrame(smoothScrollLoop);
    return () => cancelAnimationFrame(animationFrameId);
  }, []);

  const stopRecording = useCallback(() => {
    isRecordingRef.current = false;
    setIsRecording(false);
    if (restartTimerRef.current) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (engineWatchdogRef.current) {
      window.clearTimeout(engineWatchdogRef.current);
      engineWatchdogRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {}
  }, []);

  // 2. 실제 음성 엔진 응답 감시(Watchdog)가 포함된 음성 인식 시작
  const startRecordingWithLang = useCallback(
    (targetLang: SupportedLang) => {
      if (restartTimerRef.current) {
        window.clearTimeout(restartTimerRef.current);
        restartTimerRef.current = null;
      }
      if (engineWatchdogRef.current) {
        window.clearTimeout(engineWatchdogRef.current);
        engineWatchdogRef.current = null;
      }
      try {
        recognitionRef.current?.stop();
      } catch {}

      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

      if (!SpeechRecognition) {
        setCompatIssue({
          title: '음성 인식 엔진 미지원',
          description: '현재 기기에서 Web Speech API를 사용할 수 없습니다.',
          actionLabel: 'Google Play에서 Chrome 설치',
          actionUrl: PLAY_STORE_CHROME_URL,
        });
        return;
      }

      const recognition = new SpeechRecognition();
      recognition.lang = targetLang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      let audioStarted = false;

      engineWatchdogRef.current = window.setTimeout(() => {
        if (!audioStarted && isRecordingRef.current) {
          stopRecording();
          const isAndroid = /android/i.test(navigator.userAgent);
          setCompatIssue({
            title: '음성 인식 엔진 응답 없음',
            description:
              'Chrome 브라우저가 구버전이거나 Google 음성 인식 서비스가 비활성화되어 있습니다. Chrome 또는 Google 음성 서비스를 최신 버전으로 업데이트해 주세요.',
            actionLabel: isAndroid
              ? 'Google Play에서 Chrome 업데이트'
              : 'Google 음성 서비스 확인',
            actionUrl: isAndroid ? PLAY_STORE_CHROME_URL : PLAY_STORE_SPEECH_URL,
          });
        }
      }, 3500);

      recognition.onaudiostart = () => {
        audioStarted = true;
        if (engineWatchdogRef.current) {
          window.clearTimeout(engineWatchdogRef.current);
          engineWatchdogRef.current = null;
        }
      };

      recognition.onresult = (event: any) => {
        audioStarted = true;
        const lastIdx = event.results.length - 1;
        const latestTranscript = event.results[lastIdx][0].transcript;

        if (latestTranscript && latestTranscript.trim()) {
          setLastHeard(latestTranscript.trim());
          const { start, end } = visibleRangeRef.current();
          matchCallbackRef.current(
            latestTranscript,
            start,
            end,
            manualScrollRef.current,
            () => resumeRef.current()
          );
        }
      };

      recognition.onerror = (event: any) => {
        if (engineWatchdogRef.current) {
          window.clearTimeout(engineWatchdogRef.current);
          engineWatchdogRef.current = null;
        }

        if (event.error === 'not-allowed' || event.error === 'audio-capture') {
          stopRecording();
          setCompatIssue({
            title: '마이크 접근 권한 필요',
            description:
              '마이크 권한이 차단되어 있거나 다른 앱에서 마이크를 사용 중입니다. 기기 설정에서 마이크 권한을 허용한 뒤 다시 시도해 주세요.',
            actionLabel: 'Google Play 공식 앱 확인',
            actionUrl: GOOGLE_PLAY_APP_URL,
          });
        } else if (event.error === 'service-not-allowed' || event.error === 'language-not-supported') {
          stopRecording();
          setCompatIssue({
            title: '필수 음성 엔진 미설치',
            description:
              '현재 기기에 선택된 언어의 Google 음성 인식 엔진이 설치되어 있지 않습니다. Google 음성 서비스를 먼저 설치·업데이트해 주세요.',
            actionLabel: '필수 음성 서비스 설치하기',
            actionUrl: PLAY_STORE_SPEECH_URL,
          });
        }
      };

      recognition.onend = () => {
        if (isRecordingRef.current) {
          restartTimerRef.current = window.setTimeout(() => {
            if (isRecordingRef.current) {
              try {
                recognition.start();
              } catch {}
            }
          }, 250);
        }
      };

      recognitionRef.current = recognition;
      isRecordingRef.current = true;
      setIsRecording(true);
      try {
        recognition.start();
      } catch {
        stopRecording();
        setCompatIssue({
          title: '음성 엔진 실행 실패',
          description:
            '브라우저에서 음성 엔진을 시작할 수 없습니다. Google 음성 서비스 설치 상태를 확인해 주세요.',
          actionLabel: '필수 음성 서비스 설치하기',
          actionUrl: PLAY_STORE_SPEECH_URL,
        });
      }
    },
    [stopRecording]
  );

  const toggleRecording = useCallback(() => {
    if (segments.length === 0) return;
    if (isRecording) stopRecording();
    else startRecordingWithLang(lang);
  }, [segments.length, isRecording, stopRecording, startRecordingWithLang, lang]);

  const handleLanguageChange = (nextLang: SupportedLang) => {
    setLang(nextLang);
    setShowLangMenu(false);
    if (isRecording) {
      startRecordingWithLang(nextLang);
    }
  };

  const initScriptAndStart = useCallback(
    (parsed: ScriptSegment[]) => {
      const detectedLang = detectScriptLanguage(parsed);
      setLang(detectedLang);
      setSegments(parsed);
      setDonateDismissed(false);
      jumpToSegment(0);
      virtualScrollRef.current = 0;
      if (containerRef.current) containerRef.current.scrollTop = 0;
      manualScrollRef.current = false;
      setIsManualScroll(false);
      startRecordingWithLang(detectedLang);
    },
    [jumpToSegment, startRecordingWithLang]
  );

  const handleFileProcess = async (file: File) => {
    try {
      const parsed = await parseFileClientSide(file);
      if (parsed.length > 0) {
        initScriptAndStart(parsed);
      } else {
        alert('문서에서 추출된 텍스트가 없습니다.');
      }
    } catch (err: any) {
      alert(err.message || '파일을 읽는 중 오류가 발생했습니다.');
    }
  };

  const handleTextSubmit = () => {
    if (!rawText.trim()) return;
    const parsed = parseRawTextToSegments(rawText);
    if (parsed.length > 0) {
      initScriptAndStart(parsed);
      setShowPasteModal(false);
      setRawText('');
    }
  };

  const handleExitApp = () => {
    stopRecording();
    try {
      window.close();
    } catch {}
    document.body.innerHTML =
      '<div style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0a0a0a;color:#a3a3a3;font-family:sans-serif;text-align:center;padding:24px;"><p style="font-size:18px;font-weight:bold;color:#f5f5f5;margin-bottom:8px;">FloorPrompter가 종료되었습니다</p><p style="font-size:14px;">창을 닫아주세요.</p></div>';
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (showPasteModal || showDonateModal || compatIssue || tag === 'TEXTAREA' || tag === 'INPUT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        toggleRecording();
      } else if (e.code === 'ArrowUp') {
        e.preventDefault();
        if (segments.length > 0) {
          jumpToSegment(Math.max(0, activeId - 1));
          resumeAutoScroll();
        }
      } else if (e.code === 'ArrowDown') {
        e.preventDefault();
        if (segments.length > 0) {
          jumpToSegment(Math.min(segments.length - 1, activeId + 1));
          resumeAutoScroll();
        }
      } else if (e.key.toLowerCase() === 'm') {
        setIsMirrored((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showPasteModal, showDonateModal, compatIssue, toggleRecording, segments.length, activeId, jumpToSegment, resumeAutoScroll]);

  const renderStatusBadge = () => {
    if (segments.length === 0) {
      return (
        <div
          title="대본을 열면 음성 추적이 자동 시작됩니다"
          className="w-9 h-9 rounded-full bg-neutral-800 text-neutral-500 flex items-center justify-center shrink-0"
        >
          <MicOff size={17} />
        </div>
      );
    }

    if (!isRecording) {
      return (
        <button
          onClick={() => startRecordingWithLang(lang)}
          title="음성 추적 일시정지됨 (클릭 또는 Space로 재개)"
          className="w-9 h-9 rounded-full bg-neutral-800 hover:bg-neutral-700 text-neutral-400 flex items-center justify-center shrink-0 transition"
        >
          <MicOff size={17} />
        </button>
      );
    }

    if (isManualScroll) {
      return (
        <button
          onClick={stopRecording}
          title="수동 탐색 중 — 해당 화면 문장을 읽으면 자동 합류 (클릭 시 일시정지)"
          className="w-9 h-9 rounded-full bg-sky-500/20 text-sky-400 flex items-center justify-center shrink-0 transition"
        >
          <Compass size={17} />
        </button>
      );
    }

    if (status === 'listening') {
      return (
        <button
          onClick={stopRecording}
          title="실시간 음성 추적 중 (클릭 또는 Space로 일시정지)"
          className="w-9 h-9 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0 transition"
        >
          <Mic size={17} className="animate-pulse" />
        </button>
      );
    }

    return (
      <button
        onClick={stopRecording}
        title="대기 중 — 침묵 또는 애드리브 감지 (클릭 또는 Space로 일시정지)"
        className="w-9 h-9 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0 transition"
      >
        <PauseCircle size={17} />
      </button>
    );
  };

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleFileProcess(file);
      }}
      className="flex flex-col h-screen bg-neutral-950 text-neutral-100 select-none relative overflow-hidden"
    >
      {isDragging && (
        <div className="absolute inset-0 z-50 bg-emerald-950/80 border-4 border-dashed border-emerald-400 flex items-center justify-center text-2xl font-bold text-emerald-200">
          여기에 대본 파일(PDF, DOCX, MD, TXT)을 놓으세요
        </div>
      )}

      {/* 상단 고정 1줄 컨트롤 바 */}
      <header className="h-14 bg-neutral-900 border-b border-neutral-800 px-3 sm:px-4 flex flex-col justify-between shrink-0 z-30 relative">
        <div className="flex-1 flex items-center justify-between gap-1.5 flex-nowrap">
          <div className="flex items-center gap-2 shrink-0">
            {renderStatusBadge()}

            <div ref={langMenuRef} className="relative">
              <button
                onClick={() => setShowLangMenu((prev) => !prev)}
                title="음성 인식 언어 변경"
                className="h-9 px-2.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-200 flex items-center gap-1 text-xs font-mono font-bold shrink-0 transition"
              >
                <Globe size={15} className="text-amber-400" />
                <span>{currentLangShort}</span>
              </button>

              {showLangMenu && (
                <div className="absolute left-0 top-11 z-30 w-32 bg-neutral-900 border border-neutral-700 rounded-xl shadow-2xl py-1.5 flex flex-col">
                  {LANG_OPTIONS.map((opt) => {
                    const isSelected = lang === opt.code;
                    return (
                      <button
                        key={opt.code}
                        onClick={() => handleLanguageChange(opt.code)}
                        className={`px-3.5 py-2 text-left text-xs flex items-center justify-between hover:bg-neutral-800 transition ${
                          isSelected ? 'text-amber-300 font-bold' : 'text-neutral-300'
                        }`}
                      >
                        <span>{opt.name}</span>
                        {isSelected && <Check size={14} className="text-amber-400" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {totalCount > 0 && (
              <span className="font-mono text-xs text-neutral-400 tabular-nums hidden md:inline">
                <strong className="text-amber-400">{readCount}</strong>/{totalCount} ({progressPercent}%)
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-nowrap">
            <label
              title="파일 열기 (PDF, DOCX, MD, TXT)"
              className="h-9 px-2.5 sm:px-3 rounded bg-neutral-800 hover:bg-neutral-700 cursor-pointer text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Upload size={15} />
              <span className="hidden sm:inline">파일 열기</span>
              <input
                type="file"
                accept=".pdf,.docx,.md,.txt"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileProcess(f);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>

            <button
              onClick={() => setShowPasteModal(true)}
              title="텍스트 직접 입력"
              className="h-9 px-2.5 sm:px-3 rounded bg-neutral-800 hover:bg-neutral-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <FileText size={15} />
              <span className="hidden sm:inline">텍스트 입력</span>
            </button>

            <button
              onClick={() => setIsMirrored((prev) => !prev)}
              title="좌우 반전 거울 모드 (단축키: M)"
              className={`h-9 px-2.5 sm:px-3 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                isMirrored
                  ? 'bg-amber-500 text-neutral-950 font-bold'
                  : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200'
              }`}
            >
              <FlipHorizontal size={15} />
              <span className="hidden md:inline">거울 모드</span>
            </button>

            <div className="h-9 flex items-center bg-neutral-800 rounded px-0.5 sm:px-1 shrink-0">
              <button
                onClick={() => setFontSize((f) => Math.max(20, f - 4))}
                className="p-1.5 hover:text-amber-300"
                title="글자 작게"
              >
                <ZoomOut size={15} />
              </button>
              <span className="w-8 sm:w-9 text-center font-mono text-xs tabular-nums">{fontSize}</span>
              <button
                onClick={() => setFontSize((f) => Math.min(84, f + 4))}
                className="p-1.5 hover:text-amber-300"
                title="글자 크게"
              >
                <ZoomIn size={15} />
              </button>
            </div>

            <button
              onClick={() => setShowDonateModal(true)}
              title="개발자 응원하기 (후원)"
              className="w-9 h-9 rounded bg-neutral-800 hover:bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0 transition"
            >
              <Coffee size={16} />
            </button>
          </div>
        </div>

        <div className="w-full h-1 bg-neutral-800 overflow-hidden">
          <div className="h-full bg-amber-400 transition-all duration-300" style={{ width: `${progressPercent}%` }} />
        </div>
      </header>

      {/* 프롬프터 본문 */}
      <main
        ref={containerRef}
        onWheel={engageManualScroll}
        onTouchMove={engageManualScroll}
        onPointerDown={(e) => {
          const rect = containerRef.current?.getBoundingClientRect();
          if (rect && e.clientX > rect.right - 20) {
            engageManualScroll();
          }
        }}
        style={{ transform: isMirrored ? 'scaleX(-1)' : 'none' }}
        className="flex-1 overflow-y-auto px-6 sm:px-8 pt-[38vh] pb-[62vh] md:px-16 transition-transform duration-200 z-0"
      >
        {segments.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 text-neutral-400 -mt-[15vh] text-center">
            <p className="text-base sm:text-lg">PDF, DOCX, MD, TXT 파일을 화면에 끌어다 놓거나</p>
            <button
              onClick={() => setShowPasteModal(true)}
              className="px-5 py-2.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-100 font-medium text-sm sm:text-base"
            >
              여기를 눌러 일반 텍스트 직접 붙여넣기
            </button>
            <p className="text-xs text-neutral-500 mt-2">
              모든 대본과 음성은 서버에 저장되지 않고 내 브라우저에서만 안전하게 처리됩니다.
            </p>

            {/* 공식 Google Play 스토어 안내 버튼 */}
            <a
              href={GOOGLE_PLAY_APP_URL}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs text-neutral-300 transition"
            >
              <span>Google Play 스토어에서 공식 앱 받기</span>
              <ExternalLink size={13} className="text-neutral-500" />
            </a>
          </div>
        ) : (
          <div
            style={{
              fontSize: `${fontSize}px`,
              lineHeight: 1.75,
              wordBreak: 'keep-all',
              overflowWrap: 'break-word',
            }}
            className="max-w-5xl mx-auto whitespace-pre-wrap"
          >
            {segments.map((seg, idx) => {
              const isCurrent = seg.id === activeId;
              const isRead = seg.id < activeId;
              return (
                <React.Fragment key={seg.id}>
                  <span
                    ref={(el) => { spanRefs.current[idx] = el; }}
                    onClick={() => {
                      jumpToSegment(seg.id);
                      resumeAutoScroll();
                    }}
                    className={`inline cursor-pointer rounded px-1.5 py-0.5 transition-colors duration-200 ${
                      isCurrent
                        ? 'bg-amber-400/25 text-amber-300 font-bold'
                        : isRead
                        ? 'text-neutral-500'
                        : 'text-neutral-100 hover:bg-neutral-800/60'
                    }`}
                  >
                    {seg.text}{' '}
                  </span>
                  {seg.breakAfter && <br />}
                  {seg.paragraphGap && <div className="h-6" />}
                </React.Fragment>
              );
            })}
          </div>
        )}
      </main>

      {segments.length > 0 && isManualScroll && (
        <button
          onClick={resumeAutoScroll}
          className="fixed bottom-12 right-6 sm:right-8 z-20 flex items-center gap-2 px-4 py-2.5 rounded-full bg-sky-600 hover:bg-sky-500 text-white font-semibold text-sm shadow-lg transition"
        >
          <Compass size={17} />
          <span>이전 위치로 복귀</span>
        </button>
      )}

      {totalCount > 0 && readCount === totalCount && !isManualScroll && !donateDismissed && !showDonateModal && (
        <div className="fixed bottom-12 right-6 sm:right-8 z-20 bg-neutral-900 border border-amber-500/40 rounded-xl p-4 shadow-2xl max-w-xs flex flex-col gap-2.5">
          <div className="flex justify-between items-start">
            <p className="text-sm font-semibold text-amber-300">오늘 발표·강의 수고하셨습니다!</p>
            <button onClick={() => setDonateDismissed(true)} className="text-neutral-500 hover:text-neutral-300">
              <X size={15} />
            </button>
          </div>
          <p className="text-xs text-neutral-400 leading-relaxed">
            프롬프터가 도움이 되셨다면 개발자에게 커피 한 잔으로 응원해 주세요.
          </p>
          <button
            onClick={() => setShowDonateModal(true)}
            className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold text-xs transition"
          >
            커피 한 잔 응원하기 ☕
          </button>
        </div>
      )}

      {segments.length > 0 && (
        <footer className="h-8 bg-neutral-900/90 border-t border-neutral-800 px-4 sm:px-6 text-xs text-neutral-400 flex items-center justify-between shrink-0 z-10">
          <div className="truncate">
            {isRecording ? (
              <>인식: <span className="text-neutral-200">{lastHeard || '대기 중...'}</span></>
            ) : (
              <span className="text-neutral-500">일시정지됨 (Space 키로 재개)</span>
            )}
          </div>
          <div className="shrink-0 text-neutral-500 hidden sm:block">
            Space: 일시정지 | ↑↓: 문장이동 | M: 거울모드
          </div>
        </footer>
      )}

      {/* 호환성 미지원 / 필수 음성 엔진 미설치 안내 및 종료 선택 모달 */}
      {compatIssue && (
        <div className="fixed inset-0 z-50 bg-neutral-950/95 flex items-center justify-center p-6">
          <div className="bg-neutral-900 border border-amber-500/40 rounded-2xl max-w-md w-full p-6 text-center flex flex-col items-center gap-4 shadow-2xl">
            <div className="w-12 h-12 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center">
              <AlertTriangle size={24} />
            </div>
            <h2 className="text-lg font-bold text-neutral-100">{compatIssue.title}</h2>
            <p className="text-sm text-neutral-300 leading-relaxed">{compatIssue.description}</p>
            <div className="flex flex-col gap-2.5 w-full mt-2">
              <a
                href={compatIssue.actionUrl}
                target="_blank"
                rel="noreferrer"
                className="w-full py-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-1.5 transition"
              >
                <span>{compatIssue.actionLabel}</span>
                <ExternalLink size={15} />
              </a>
              <button
                onClick={handleExitApp}
                className="w-full py-2.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-medium text-sm transition"
              >
                앱 종료
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 대본 직접 입력 모달 */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-neutral-900 border border-neutral-700 rounded-xl w-full max-w-2xl p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">대본 텍스트 직접 입력</h2>
              <button onClick={() => setShowPasteModal(false)} className="text-neutral-400 hover:text-white">
                <X size={20} />
              </button>
            </div>
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="여기에 대본 텍스트를 붙여넣으세요 (줄바꿈과 문단 간격이 그대로 유지됩니다)..."
              className="w-full h-64 p-4 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 text-base focus:outline-none focus:border-emerald-500 resize-none select-text"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowPasteModal(false)}
                className="px-4 py-2 rounded bg-neutral-800 hover:bg-neutral-700 text-sm"
              >
                취소
              </button>
              <button
                onClick={handleTextSubmit}
                className="px-5 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm"
              >
                프롬프터에 적용하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 도네이션(후원) 모달 */}
      {showDonateModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-neutral-900 border border-neutral-700 rounded-2xl w-full max-w-md p-6 flex flex-col items-center text-center gap-4">
            <div className="w-full flex justify-between items-center">
              <span className="text-base font-bold text-neutral-100">개발자 응원하기 ☕</span>
              <button onClick={() => setShowDonateModal(false)} className="text-neutral-400 hover:text-white">
                <X size={20} />
              </button>
            </div>
            <p className="text-xs text-neutral-400 leading-relaxed">
              FloorPrompter는 로그인이나 서버 저장 없이 브라우저에서 무료로 동작합니다.<br />
              보내주신 후원은 기능 개선과 무료 운영 유지에 큰 힘이 됩니다.
            </p>
            {qrLoaded && (
              <div className="flex flex-col items-center gap-2">
                <div className="bg-white p-3 rounded-xl">
                  <img
                    src="/kakaopay-qr.png"
                    alt="카카오페이 후원 QR"
                    onError={() => setQrLoaded(false)}
                    className="w-40 h-40 object-contain"
                  />
                </div>
                <span className="text-xs text-neutral-400">스마트폰 카메라로 스캔 (카카오페이 송금)</span>
              </div>
            )}
            <a
              href="https://buymeacoffee.com"
              target="_blank"
              rel="noreferrer"
              className="w-full py-2.5 rounded-lg bg-[#FFDD00] hover:bg-[#f5d400] text-neutral-950 font-bold text-sm transition"
            >
              Buy Me a Coffee로 후원하기
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
