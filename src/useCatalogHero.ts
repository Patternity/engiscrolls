import { useEffect, useRef, useState } from 'react';

const desktop = '(min-width: 761px)';
const short = '(min-width: 761px) and (max-height: 580px)';

export function useCatalogHero(restoredOffset: number) {
  const results = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(() => matchMedia(short).matches || (matchMedia(desktop).matches && restoredOffset > 0));
  useEffect(() => {
    const pane = results.current;
    if (!pane) return;
    const wide = matchMedia(desktop);
    const small = matchMedia(short);
    let distance = 0;
    let last = 0;
    let dragTop: number | undefined;
    function reset() {
      distance = 0;
      setCompact(small.matches);
    }
    function intent(delta: number) {
      if (!wide.matches || !delta) return;
      const now = performance.now();
      if (now - last > 220 || Math.sign(distance) !== Math.sign(delta)) distance = 0;
      last = now;
      if (delta < 0 && (pane!.scrollTop > 1 || small.matches)) {
        distance = 0;
        return;
      }
      distance += delta;
      if (Math.abs(distance) >= 32) {
        setCompact(distance > 0);
        distance = 0;
      }
    }
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      intent(event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pane!.clientHeight : 1));
    }
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === ' ' && event.target !== pane) return;
      if (['ArrowDown', 'PageDown', 'End'].includes(event.key) || (event.key === ' ' && !event.shiftKey)) intent(40);
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) intent(-40);
    }
    function down(event: PointerEvent) {
      if (event.target === pane && event.clientX >= pane!.getBoundingClientRect().left + pane!.clientWidth)
        dragTop = pane!.scrollTop;
    }
    function scroll() {
      if (dragTop !== undefined && pane!.scrollTop - dragTop >= 32) setCompact(true);
    }
    function up() { dragTop = undefined; }
    wide.addEventListener('change', reset);
    small.addEventListener('change', reset);
    pane.addEventListener('wheel', wheel, { passive: true });
    pane.addEventListener('keydown', key);
    pane.addEventListener('pointerdown', down);
    pane.addEventListener('scroll', scroll);
    window.addEventListener('pointerup', up);
    window.addEventListener('blur', up);
    return () => {
      wide.removeEventListener('change', reset);
      small.removeEventListener('change', reset);
      pane.removeEventListener('wheel', wheel);
      pane.removeEventListener('keydown', key);
      pane.removeEventListener('pointerdown', down);
      pane.removeEventListener('scroll', scroll);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('blur', up);
    };
  }, []);
  return { compact, results };
}
