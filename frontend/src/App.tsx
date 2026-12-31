import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Mic, MicOff, Upload, FileText, ZoomIn, ZoomOut, PauseCircle, X, Compass, FlipHorizontal, Coffee, Globe, Check, AlertTriangle, ExternalLink, Play, Pause
} from 'lucide-react';
import {
  useScriptMatcher,
  detectScriptLanguage,
  type ScriptSegment,
  type SupportedLang,
} from './hooks/useScriptMatcher';
import {
  useSpeechRecognition,
  buildPlayStoreUrl,
  PLAY_STORE_CHROME_URL,
  type CompatibilityIssue,
} from './hooks/useSpeechRecognition';

import { useAutoScroll } from './hooks/useAutoScroll';
import { parseFileClientSide, parseRawTextToSegments } from './utils/clientParser';

// 디버그 슬라이스 바 표시 스위치 배포 false (나중에 필요할 때 true로만 변경하면 즉시 활성화)
import { DebugFooter } from './components/DebugFooter';
const SHOW_DEBUG_BAR = false;

// Google Play 스토어 공식 앱 링크 생성 (안드로이드 Intent URI + 웹 폴백)
const GOOGLE_PLAY_APP_URL = buildPlayStoreUrl('kr.timefire.app.floorprompter');

// QR 자동 해독 미지원 브라우저용 예비 링크 및 해외 후원 링크 (본인 링크로 교체하세요)
const FALLBACK_KAKAOPAY_URL = 'https://qr.kakaopay.com/FGDbCsblW';
const BUYMEACOFFEE_URL = 'https://buymeacoffee.com/timefire';

const LANG_OPTIONS: { code: SupportedLang; short: string; name: string }[] = [
  { code: 'ko-KR', short: 'KO', name: '한국어' },
  { code: 'en-US', short: 'EN', name: 'English' },
  { code: 'ja-JP', short: 'JA', name: '日本語' },
  { code: 'zh-CN', short: 'ZH', name: '中文' },
];

export default function App() {
  const [segments, setSegments] = useState<ScriptSegment[]>([]);
  const [lang, setLang] = useState<SupportedLang>('ko-KR');
  const [showLangMenu, setShowLangMenu] = useState<boolean>(false);
  const [fontSize, setFontSize] = useState<number>(30);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [showPasteModal, setShowPasteModal] = useState<boolean>(false);
  const [showDonateModal, setShowDonateModal] = useState<boolean>(false);
  const [donateDismissed, setDonateDismissed] = useState<boolean>(false);
  const [qrLoaded, setQrLoaded] = useState<boolean>(true);
  const [decodedQrUrl, setDecodedQrUrl] = useState<string | null>(null);
  const [rawText, setRawText] = useState<string>('');
  const [isMirrored, setIsMirrored] = useState<boolean>(false);
  const [compatIssue, setCompatIssue] = useState<CompatibilityIssue | null>(null);

  // 마이크 없는 환경을 위한 수동 모드 및 자동 정속 스크롤(0: 꺼짐, 1~5: 배속)
  const [manualOnlyMode, setManualOnlyMode] = useState<boolean>(false);
  const [cruiseSpeed, setCruiseSpeed] = useState<number>(0);

  const langMenuRef = useRef<HTMLDivElement | null>(null);

  // 앱이 화면에 떠 있는 동안 스마트폰/태블릿 화면 자동 꺼짐(절전) 방지
  useEffect(() => {
    let wakeLock: any = null;
    const requestWakeLock = async () => {
      try {
        if ('wakeLock' in navigator) {
          wakeLock = await (navigator as any).wakeLock.request('screen');
        }
      } catch {}
    };

    requestWakeLock();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') requestWakeLock();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLock) wakeLock.release().catch(() => {});
    };
  }, []);

  // 1. 대본 매칭 엔진 훅
  const { activeId, subProgress, jumpToSegment, status, matchSpokenText } = useScriptMatcher(segments, lang);

  const activeStateRef = useRef({ activeId: 0, subProgress: 0 });
  useEffect(() => {
    activeStateRef.current = { activeId, subProgress };
  }, [activeId, subProgress]);

  const isListeningRef = useRef<boolean>(false);

  // 2. 자동 스크롤 및 화면 가시 범위 훅
  const {
    containerRef,
    spanRefs,
    isManualScroll,
    manualScrollRef,
    engageManualScroll,
    resumeAutoScroll,
    resetScrollTop,
    getVisibleSegmentRange,
  } = useAutoScroll(segments.length, activeStateRef, isListeningRef, cruiseSpeed);

  // 3. 음성 인식 및 6단어 FIFO 슬라이싱 훅
  const handleSliceReady = useCallback(
    (fifoSliceText: string) => {
      const { start, end } = getVisibleSegmentRange();
      matchSpokenText(fifoSliceText, start, end, manualScrollRef.current, resumeAutoScroll);
    },
    [getVisibleSegmentRange, matchSpokenText, manualScrollRef, resumeAutoScroll]
  );

  const {
    isRecording,
    lastHeard,
    debugSlice,
    startRecordingWithLang,
    stopRecording,
    toggleRecording,
    clearFifoBuffer,
  } = useSpeechRecognition({
    segments,
    lang,
    setLang,
    activeIdRef: activeStateRef,
    onSliceReady: handleSliceReady,
    onCompatIssue: setCompatIssue,
  });

  isListeningRef.current = isRecording;

  // 수동 전용 모드가 켜지면 남아있는 마이크 거부 상태를 즉시 해제
  useEffect(() => {
    if (manualOnlyMode && compatIssue?.type === 'mic_denied') {
      setCompatIssue(null);
    }
  }, [manualOnlyMode, compatIssue]);

  // 마이크 권한 거부 시 대본(segments)은 유지하고 녹음만 중지
  useEffect(() => {
    if (compatIssue?.type === 'mic_denied') {
      stopRecording();
    }
  }, [compatIssue, stopRecording]);

  // 마이크 없이 수동/정속 스크롤로 즉시 진입하는 핸들러
  const handleEnterWithoutMic = (initialCruiseSpeed: number) => {
    stopRecording();
    setManualOnlyMode(true);
    setCruiseSpeed(initialCruiseSpeed);
    setCompatIssue(null);
    resumeAutoScroll();
  };

  // 마이크 권한 재요청 핸들러
  const handleRetryMicPermission = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setManualOnlyMode(false);
      setCruiseSpeed(0);
      setCompatIssue(null);
      if (segments.length > 0) {
        startRecordingWithLang(lang);
      }
    } catch {
      alert('아직 마이크 권한이 허용되지 않았습니다.\n브라우저 주소창 왼쪽 설정 아이콘 또는 기기 앱 설정에서 마이크를 허용해 주세요.');
    }
  };

  // 로드된 QR 이미지에서 실제 URL 자동 추출
  const handleQrImageLoad = async (e: React.SyntheticEvent<HTMLImageElement>) => {
    try {
      if ('BarcodeDetector' in window) {
        const detector = new (window as any).BarcodeDetector({ formats: ['qr_code'] });
        const barcodes = await detector.detect(e.currentTarget);
        if (barcodes.length > 0 && barcodes[0].rawValue) {
          setDecodedQrUrl(barcodes[0].rawValue);
        }
      }
    } catch {
      // 미지원 브라우저에서는 FALLBACK_KAKAOPAY_URL로 자동 대체
    }
  };

  const moveCursorToSegment = useCallback(
    (targetId: number) => {
      clearFifoBuffer();
      jumpToSegment(targetId);
    },
    [clearFifoBuffer, jumpToSegment]
  );

  // 초기 브라우저 호환성 점검
  useEffect(() => {
    const ua = navigator.userAgent;
    const uaLower = ua.toLowerCase();
    const isAndroid = /android/.test(uaLower);
    const isInApp = /kakaotalk|instagram|naver|line|fbav|fban|everytime/.test(uaLower);
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (isInApp) {
      setCompatIssue({
        type: 'compat',
        title: '인앱 브라우저 실행 제한',
        description: '카카오톡·네이버 등 내부 브라우저에서는 음성 인식이 차단됩니다. Google Chrome에서 실행해 주세요.',
        actionLabel: 'Google Chrome 열기 / 업데이트',
        actionUrl: PLAY_STORE_CHROME_URL,
      });
      return;
    }

    const chromeMatch = ua.match(/Chrome\/(\d+)/);
    if (chromeMatch && parseInt(chromeMatch[1], 10) < 120) {
      setCompatIssue({
        type: 'compat',
        title: `Chrome 브라우저 업데이트 필요 (현재 v${chromeMatch[1]})`,
        description: '실시간 음성 인식을 위해 Google Chrome 최신 버전(v120 이상)이 필요합니다.',
        actionLabel: 'Google Play에서 Chrome 업데이트',
        actionUrl: PLAY_STORE_CHROME_URL,
      });
      return;
    }

    if (!SpeechRecognition) {
      setCompatIssue({
        type: 'compat',
        title: '음성 인식 미지원 브라우저',
        description: '현재 브라우저는 실시간 음성 인식을 지원하지 않습니다. Google Chrome 최신 버전을 설치해 주세요.',
        actionLabel: isAndroid ? 'Google Play에서 Chrome 설치' : 'Chrome 브라우저 안내',
        actionUrl: PLAY_STORE_CHROME_URL,
      });
    }
  }, []);

  // 완독 자동 종료가 이미 한 번 실행되었는지 기록
  const hasAutoFinishedRef = useRef<boolean>(false);

  // 마지막 문장 100% 완독 시 최초 1회만 자동 일시정지
  useEffect(() => {
    if (
      isRecording &&
      !hasAutoFinishedRef.current &&
      segments.length > 0 &&
      activeId === segments.length - 1 &&
      subProgress >= 0.9
    ) {
      const timer = window.setTimeout(() => {
        hasAutoFinishedRef.current = true;
        stopRecording();
      }, 1200);
      return () => window.clearTimeout(timer);
    }
  }, [isRecording, segments.length, activeId, subProgress, stopRecording]);

  // 언어 드롭다운 외부 클릭 닫기
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setShowLangMenu(false);
      }
    };
    if (showLangMenu) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showLangMenu]);

  const handleLanguageChange = (nextLang: SupportedLang) => {
    setLang(nextLang);
    setShowLangMenu(false);
    if (isRecording) startRecordingWithLang(nextLang);
  };

  const initScriptAndStart = useCallback(
    (parsed: ScriptSegment[]) => {
      const detectedLang = detectScriptLanguage(parsed);
      setLang(detectedLang);
      setSegments(parsed);
      setDonateDismissed(false);
      moveCursorToSegment(0);
      resetScrollTop();
      hasAutoFinishedRef.current = false;

      if (!manualOnlyMode && cruiseSpeed === 0) {
        startRecordingWithLang(detectedLang);
      }
    },
    [moveCursorToSegment, resetScrollTop, startRecordingWithLang, manualOnlyMode, cruiseSpeed]
  );

  const handleFileProcess = async (file: File) => {
    try {
      const parsed = await parseFileClientSide(file);
      if (parsed.length > 0) initScriptAndStart(parsed);
      else alert('문서에서 추출된 텍스트가 없습니다.');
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
      if (showPasteModal || showDonateModal || (compatIssue && compatIssue.type !== 'mic_denied') || tag === 'TEXTAREA' || tag === 'INPUT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (manualOnlyMode || cruiseSpeed > 0) {
          setCruiseSpeed((prev) => (prev > 0 ? 0 : 2));
          resumeAutoScroll();
        } else {
          toggleRecording();
        }
      } else if (e.code === 'ArrowUp' && segments.length > 0) {
        e.preventDefault();
        moveCursorToSegment(Math.max(0, activeId - 1));
        resumeAutoScroll();
      } else if (e.code === 'ArrowDown' && segments.length > 0) {
        e.preventDefault();
        moveCursorToSegment(Math.min(segments.length - 1, activeId + 1));
        resumeAutoScroll();
      } else if (e.key.toLowerCase() === 'm') {
        setIsMirrored((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showPasteModal, showDonateModal, compatIssue, toggleRecording, segments.length, activeId, moveCursorToSegment, resumeAutoScroll, manualOnlyMode, cruiseSpeed]);

  const totalCount = segments.length;
  const readCount = totalCount > 0 ? activeId + 1 : 0;
  const progressPercent = totalCount > 0 ? Math.round((readCount / totalCount) * 100) : 0;
  const currentLangShort = LANG_OPTIONS.find((l) => l.code === lang)?.short || 'KO';
  const showMicDeniedView = compatIssue?.type === 'mic_denied' && !manualOnlyMode;

  const renderStatusBadge = () => {
    if (segments.length === 0) {
      return (
        <div className="w-9 h-9 rounded-full bg-neutral-800 text-neutral-500 flex items-center justify-center shrink-0">
          <MicOff size={17} />
        </div>
      );
    }
    if (!isRecording) {
      return (
        <button
          onClick={() => {
            setManualOnlyMode(false);
            setCruiseSpeed(0);
            startRecordingWithLang(lang);
          }}
          title="음성 추적 꺼짐 (클릭하여 마이크 음성 추적 시작)"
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
          title="수동 탐색 중 — 해당 화면 문장을 읽으면 자동 합류"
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
        title="대기 중 — 침묵 또는 애드리브 감지"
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

      {/* 상단 컨트롤 바 */}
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
                  {LANG_OPTIONS.map((opt) => (
                    <button
                      key={opt.code}
                      onClick={() => handleLanguageChange(opt.code)}
                      className={`px-3.5 py-2 text-left text-xs flex items-center justify-between hover:bg-neutral-800 transition ${
                        lang === opt.code ? 'text-amber-300 font-bold' : 'text-neutral-300'
                      }`}
                    >
                      <span>{opt.name}</span>
                      {lang === opt.code && <Check size={14} className="text-amber-400" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 자동 정속 스크롤 컨트롤 (대본이 있을 때 표시) */}
            {totalCount > 0 && (
              <div className="h-9 flex items-center bg-neutral-800 rounded px-1 shrink-0">
                <button
                  onClick={() => {
                    if (cruiseSpeed > 0) {
                      setCruiseSpeed(0);
                    } else {
                      stopRecording();
                      setManualOnlyMode(true);
                      resumeAutoScroll();
                      setCruiseSpeed(2);
                    }
                  }}
                  title={cruiseSpeed > 0 ? '정속 스크롤 일시정지' : '자동 정속 스크롤 시작 (마이크 불필요)'}
                  className={`px-2 py-1 rounded text-xs font-medium flex items-center gap-1 transition ${
                    cruiseSpeed > 0 ? 'bg-emerald-600 text-white font-bold' : 'text-neutral-300 hover:text-amber-300'
                  }`}
                >
                  {cruiseSpeed > 0 ? <Pause size={13} /> : <Play size={13} />}
                  <span className="hidden sm:inline">{cruiseSpeed > 0 ? `${cruiseSpeed}x` : '정속'}</span>
                </button>
                {cruiseSpeed > 0 && (
                  <button
                    onClick={() => setCruiseSpeed((s) => (s >= 5 ? 1 : s + 1))}
                    title="정속 스크롤 속도 변경 (1x~5x)"
                    className="px-1.5 py-1 text-[11px] font-mono text-amber-300 hover:text-amber-200"
                  >
                    +속도
                  </button>
                )}
              </div>
            )}

            {totalCount > 0 && (
              <span className="font-mono text-xs text-neutral-400 tabular-nums hidden md:inline">
                <strong className="text-amber-400">{readCount}</strong>/{totalCount} ({progressPercent}%)
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-nowrap">
            <label className="h-9 px-2.5 sm:px-3 rounded bg-neutral-800 hover:bg-neutral-700 cursor-pointer text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0">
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
              className="h-9 px-2.5 sm:px-3 rounded bg-neutral-800 hover:bg-neutral-700 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <FileText size={15} />
              <span className="hidden sm:inline">텍스트 입력</span>
            </button>

            <button
              onClick={() => setIsMirrored((prev) => !prev)}
              className={`h-9 px-2.5 sm:px-3 rounded text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${
                isMirrored ? 'bg-amber-500 text-neutral-950 font-bold' : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200'
              }`}
            >
              <FlipHorizontal size={15} />
              <span className="hidden md:inline">거울 모드</span>
            </button>

            <div className="h-9 flex items-center bg-neutral-800 rounded px-0.5 sm:px-1 shrink-0">
              <button
                onClick={() => setFontSize((f) => Math.max(20, f - 2))}
                className="p-1.5 hover:text-amber-300"
                title="글자 작게 (최소 20)"
              >
                <ZoomOut size={15} />
              </button>
              <span className="w-8 sm:w-9 text-center font-mono text-xs tabular-nums">{fontSize}</span>
              <button
                onClick={() => setFontSize((f) => Math.min(90, f + 2))}
                className="p-1.5 hover:text-amber-300"
                title="글자 크게 (최대 90)"
              >
                <ZoomIn size={15} />
              </button>
            </div>

            <button
              onClick={() => setShowDonateModal(true)}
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
          if (rect && e.clientX > rect.right - 20) engageManualScroll();
        }}
        style={{ transform: isMirrored ? 'scaleX(-1)' : 'none' }}
        className="flex-1 overflow-y-auto px-4 sm:px-6 md:px-10 pt-[38vh] pb-[64vh] transition-transform duration-200 z-0"
      >
        {showMicDeniedView ? (
          <div className="flex flex-col items-center justify-center gap-4 text-neutral-300 -mt-[15vh] text-center max-w-md mx-auto px-4">
            <div className="w-14 h-14 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center">
              <MicOff size={28} />
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-neutral-100">{compatIssue?.title}</h2>
            <p className="text-xs sm:text-sm text-neutral-400 leading-relaxed">
              {compatIssue?.description}
            </p>
            <div className="flex flex-col gap-2.5 w-full mt-2">
              <button
                onClick={handleRetryMicPermission}
                className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-lg transition"
              >
                <Mic size={17} />
                <span>{compatIssue?.actionLabel}</span>
              </button>
              <button
                onClick={() => handleEnterWithoutMic(0)}
                className="w-full py-3 px-4 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-100 font-semibold text-sm flex items-center justify-center gap-2 transition"
              >
                <Compass size={17} className="text-sky-400" />
                <span>마이크 없이 수동 스크롤로만 사용하기</span>
              </button>
              <button
                onClick={() => handleEnterWithoutMic(2)}
                className="w-full py-3 px-4 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-amber-300 font-semibold text-sm flex items-center justify-center gap-2 transition"
              >
                <Play size={17} />
                <span>마이크 없이 자동 정속 스크롤(2x)로 시작하기</span>
              </button>
            </div>
          </div>
        ) : segments.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 text-neutral-400 -mt-[15vh] text-center">
            <p className="text-base sm:text-lg">PDF, DOCX, MD, TXT 파일을 화면에 끌어다 놓거나</p>
            <button
              onClick={() => setShowPasteModal(true)}
              className="px-5 py-2.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-100 font-medium text-sm sm:text-base"
            >
              여기를 눌러 일반 텍스트 직접 붙여넣기
            </button>

            <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
              <button
                onClick={() => {
                  setManualOnlyMode(false);
                  setCruiseSpeed(0);
                  setShowPasteModal(true);
                }}
                className="px-3.5 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25 text-xs font-medium flex items-center gap-1.5 transition"
              >
                <Mic size={13} />
                <span>실시간 음성 추적으로 시작</span>
              </button>
              <button
                onClick={() => {
                  setManualOnlyMode(true);
                  setCruiseSpeed(2);
                  setShowPasteModal(true);
                }}
                className="px-3.5 py-1.5 rounded-full bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-300 text-xs font-medium flex items-center gap-1.5 transition"
              >
                <Play size={13} />
                <span>마이크 없이 자동 정속 스크롤로 시작</span>
              </button>
            </div>

            <p className="text-xs text-neutral-500 mt-2">
              모든 대본과 음성은 서버에 저장되지 않고 내 브라우저에서만 안전하게 처리됩니다.
            </p>
            <a
              href={GOOGLE_PLAY_APP_URL}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-xs text-neutral-300 transition"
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
            className="w-full max-w-[96vw] mx-auto whitespace-pre-wrap"
          >
            {segments.map((seg, idx) => {
              const isCurrent = seg.id === activeId;
              const isRead = seg.id < activeId;
              return (
                <React.Fragment key={seg.id}>
                  <span
                    ref={(el) => { spanRefs.current[idx] = el; }}
                    onClick={() => {
                      moveCursorToSegment(seg.id);
                      resumeAutoScroll();
                    }}
                    className={`inline cursor-pointer rounded px-1.5 py-0.5 font-medium transition-colors duration-200 ${
                      isCurrent
                        ? 'bg-amber-400/20 text-amber-300 shadow-[inset_0_-3px_0_0_#fbbf24]'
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

      {segments.length > 0 && isManualScroll && !showMicDeniedView && (
        <button
          onClick={resumeAutoScroll}
          className={`fixed ${
            SHOW_DEBUG_BAR ? 'bottom-16' : 'bottom-6'
          } right-6 sm:right-8 z-20 flex items-center gap-2 px-4 py-2.5 rounded-full bg-sky-600 hover:bg-sky-500 text-white font-semibold text-sm shadow-lg transition`}
        >
          <Compass size={17} />
          <span>이전 위치로 복귀</span>
        </button>
      )}

      {totalCount > 0 && readCount === totalCount && !isManualScroll && !donateDismissed && !showDonateModal && !showMicDeniedView && (
        <div
          className={`fixed ${
            SHOW_DEBUG_BAR ? 'bottom-16' : 'bottom-6'
          } right-6 sm:right-8 z-20 bg-neutral-900 border border-amber-500/40 rounded-xl p-4 shadow-2xl max-w-xs flex flex-col gap-2.5`}
        >
          <div className="flex justify-between items-start">
            <p className="text-sm font-semibold text-amber-300">오늘 발표·강의 수고하셨습니다!</p>
            <button onClick={() => setDonateDismissed(true)} className="text-neutral-500 hover:text-neutral-300">
              <X size={15} />
            </button>
          </div>
          <p className="text-xs text-neutral-400 leading-relaxed">
            프롬프터가 도움이 되셨다면 개발자에게 커피 한 잔으로 응원해 주세요.
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowDonateModal(true)}
              className="flex-1 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold text-xs transition"
            >
              커피 한 잔 응원하기 ☕
            </button>
            <button
              onClick={handleExitApp}
              className="px-3 py-2 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-400 hover:text-neutral-200 text-xs transition shrink-0"
            >
              앱 종료
            </button>
          </div>
        </div>
      )}

      {/* 하단 고정 상태 및 6단어 FIFO 디버그 바 */}
      {segments.length > 0 && (
        <DebugFooter
          enabled={SHOW_DEBUG_BAR}
          isRecording={isRecording}
          lastHeard={lastHeard}
          debugSlice={debugSlice}
        />
      )}

      {/* 호환성 안내 모달 */}
      {compatIssue && compatIssue.type !== 'mic_denied' && (
        <div className="fixed inset-0 z-50 bg-neutral-950/95 flex items-center justify-center p-6">
          <div className="bg-neutral-900 border border-amber-500/40 rounded-2xl max-w-md w-full p-6 text-center flex flex-col items-center gap-4 shadow-2xl">
            <div className="w-12 h-12 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center">
              <AlertTriangle size={24} />
            </div>
            <h2 className="text-lg font-bold text-neutral-100">{compatIssue.title}</h2>
            <p className="text-sm text-neutral-300 leading-relaxed">{compatIssue.description}</p>
            <div className="flex flex-col gap-2 w-full mt-2">
              {compatIssue.actionUrl && (
                <a
                  href={compatIssue.actionUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full py-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-1.5 transition"
                >
                  <span>{compatIssue.actionLabel}</span>
                  <ExternalLink size={15} />
                </a>
              )}
              <button
                onClick={() => setCompatIssue(null)}
                className="w-full py-2.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-medium text-sm transition"
              >
                닫고 계속 사용하기
              </button>
              <button
                onClick={handleExitApp}
                className="w-full py-2 rounded-lg text-neutral-500 hover:text-neutral-300 text-xs transition"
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
              placeholder="여기에 대본 텍스트를 붙여넣으세요..."
              className="w-full h-64 p-4 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-100 text-base focus:outline-none focus:border-emerald-500 resize-none select-text"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowPasteModal(false)} className="px-4 py-2 rounded bg-neutral-800 hover:bg-neutral-700 text-sm">
                취소
              </button>
              <button onClick={handleTextSubmit} className="px-5 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm">
                프롬프터에 적용하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 도네이션 모달 */}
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
              <a
                href={decodedQrUrl || FALLBACK_KAKAOPAY_URL}
                target="_blank"
                rel="noreferrer"
                title="클릭하여 카카오페이로 바로 송금하기"
                className="group flex flex-col items-center gap-2 cursor-pointer"
              >
                <div className="bg-white p-3 rounded-xl ring-2 ring-transparent group-hover:ring-[#FEE500] transition">
                  <img
                    src="/kakaopay-qr.png"
                    alt="카카오페이 후원 QR"
                    onLoad={handleQrImageLoad}
                    onError={() => setQrLoaded(false)}
                    className="w-40 h-40 object-contain"
                  />
                </div>
                <span className="text-xs text-amber-300 group-hover:underline flex items-center gap-1">
                  <span>QR 터치(클릭) 또는 카메라 스캔으로 카카오페이 송금</span>
                  <ExternalLink size={12} />
                </span>
              </a>
            )}
            <div className="w-full flex items-center gap-2">
              <a
                href={BUYMEACOFFEE_URL}
                target="_blank"
                rel="noreferrer"
                className="flex-1 py-2.5 rounded-lg bg-[#FFDD00] hover:bg-[#f5d400] text-neutral-950 font-bold text-sm transition"
              >
                Buy Me a Coffee로 후원하기
              </a>
              <button
                onClick={handleExitApp}
                className="px-3.5 py-2.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-400 hover:text-neutral-200 text-xs transition shrink-0"
              >
                앱 종료
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
