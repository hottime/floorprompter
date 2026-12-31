import { useState, useRef, useEffect, useCallback } from 'react';

export function useAutoScroll(
  segmentsLength: number,
  activeStateRef: React.MutableRefObject<{ activeId: number; subProgress: number }>,
  isActiveSpeechRef?: React.MutableRefObject<boolean>,
  cruiseSpeed: number = 0
) {
  const [isManualScroll, setIsManualScroll] = useState<boolean>(false);
  const manualScrollRef = useRef<boolean>(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const spanRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const virtualScrollRef = useRef<number>(0);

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

  const resetScrollTop = useCallback(() => {
    virtualScrollRef.current = 0;
    if (containerRef.current) containerRef.current.scrollTop = 0;
    manualScrollRef.current = false;
    setIsManualScroll(false);
  }, []);

  const getVisibleSegmentRange = useCallback(() => {
    const container = containerRef.current;
    if (!container || spanRefs.current.length === 0) return { start: 0, end: 0 };

    const containerRect = container.getBoundingClientRect();
    let start = 0;
    let end = segmentsLength - 1;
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
  }, [segmentsLength]);

  // 60fps 단방향 엔딩 크레딧 스크롤 루프 (음성 추적 + 정속 스크롤 겸용)
  useEffect(() => {
    let animationFrameId: number;
    let lastTime = performance.now();

    const smoothScrollLoop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const container = containerRef.current;
      if (container) {
        if (manualScrollRef.current) {
          virtualScrollRef.current = container.scrollTop;
        } else {
          const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);

          // 모드 A: 마이크 없는 환경을 위한 자동 정속 스크롤 (cruiseSpeed > 0)
          if (cruiseSpeed > 0) {
            const pxPerSec = 22 + cruiseSpeed * 18; // 1단계: 40px/s ~ 5단계: 112px/s
            const delta = pxPerSec * dt;
            if (delta > 0.01) {
              virtualScrollRef.current = Math.min(
                maxScroll,
                Math.max(0, virtualScrollRef.current + delta)
              );
              container.scrollTop = virtualScrollRef.current;
            }
          } else {
            // 모드 B: 기본 실시간 음성 추적 36% 기준선 / 22% 상한선 감속 스크롤
            const { activeId: curId, subProgress: curProg } = activeStateRef.current;
            const activeEl = spanRefs.current[curId];

            if (activeEl) {
              const containerRect = container.getBoundingClientRect();
              const elRect = activeEl.getBoundingClientRect();

              const targetY = containerRect.top + containerRect.height * 0.36;
              const stopCeilingY = containerRect.top + containerRect.height * 0.22;

              const innerOffset = elRect.height > 80 ? elRect.height * curProg * 0.5 : 0;
              const currentY = elRect.top + innerOffset;
              const errorPx = currentY - targetY;

              let delta = 0;

              if (errorPx > 4) {
                const speedFactor = errorPx > 120 ? 3.8 : 2.0;
                delta = errorPx * speedFactor * dt;
              } else if (isActiveSpeechRef?.current && elRect.top > stopCeilingY) {
                const remainingSpace = elRect.top - stopCeilingY;
                const easeFactor = Math.min(1, remainingSpace / 40);
                delta = 14 * easeFactor * dt;
              }

              if (delta > 0.01) {
                virtualScrollRef.current = Math.min(
                  maxScroll,
                  Math.max(0, virtualScrollRef.current + delta)
                );
                container.scrollTop = virtualScrollRef.current;
              }
            }
          }
        }
      }
      animationFrameId = requestAnimationFrame(smoothScrollLoop);
    };

    animationFrameId = requestAnimationFrame(smoothScrollLoop);
    return () => cancelAnimationFrame(animationFrameId);
  }, [activeStateRef, isActiveSpeechRef, cruiseSpeed]);

  return {
    containerRef,
    spanRefs,
    isManualScroll,
    manualScrollRef,
    engageManualScroll,
    resumeAutoScroll,
    resetScrollTop,
    getVisibleSegmentRange,
  };
}
