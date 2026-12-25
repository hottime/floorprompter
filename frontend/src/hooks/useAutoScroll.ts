import { useState, useRef, useEffect, useCallback } from 'react';

export function useAutoScroll(
  segmentsLength: number,
  activeStateRef: React.MutableRefObject<{ activeId: number; subProgress: number }>,
  isActiveSpeechRef?: React.MutableRefObject<boolean>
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

  // 60fps 단방향 엔딩 크레딧 스크롤 루프 (절대 뒤로 끌어내리지 않아 출렁거림 0%)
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
          const { activeId: curId, subProgress: curProg } = activeStateRef.current;
          const activeEl = spanRefs.current[curId];

          if (activeEl) {
            const containerRect = container.getBoundingClientRect();
            const elRect = activeEl.getBoundingClientRect();

            // 기준선: 화면 상단 36% (약 2/5 지점)
            const targetY = containerRect.top + containerRect.height * 0.36;
            // 상한선: 화면 상단 22% (약 1/5 지점 — 여기에 닿으면 내려가지 않고 부드럽게 정지 대기)
            const stopCeilingY = containerRect.top + containerRect.height * 0.22;

            const innerOffset = elRect.height > 80 ? elRect.height * curProg * 0.5 : 0;
            const currentY = elRect.top + innerOffset;
            const errorPx = currentY - targetY;

            const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
            let delta = 0;

            if (errorPx > 4) {
              // 1) 읽는 줄이 2/5(36%) 지점보다 아래에 있으면 부드럽게 위로 끌어올림
              const speedFactor = errorPx > 120 ? 3.8 : 2.0;
              delta = errorPx * speedFactor * dt;
            } else if (isActiveSpeechRef?.current && elRect.top > stopCeilingY) {
              // 2) 22%~36% 구역 안에서는 단방향 엔딩 크레딧 속도로 서서히 위로만 상승
              // 상한선(22%)에 가까워질수록 속도를 0으로 부드럽게 감속하여 턱 걸림 없이 정지
              const remainingSpace = elRect.top - stopCeilingY;
              const easeFactor = Math.min(1, remainingSpace / 40);
              delta = 14 * easeFactor * dt;
            }
            // 3) elRect.top <= stopCeilingY 인 경우: delta = 0 (아래로 역주행하지 않고 제자리 대기)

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
      animationFrameId = requestAnimationFrame(smoothScrollLoop);
    };

    animationFrameId = requestAnimationFrame(smoothScrollLoop);
    return () => cancelAnimationFrame(animationFrameId);
  }, [activeStateRef, isActiveSpeechRef]);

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
