import { useEffect, useRef } from 'react';
import { robotArm, robotBody, robotEyes } from './microbot-art';

const gestures = ['hop', 'wave', 'step'] as const;

export function AgentModeRobot({ onActivate }: { onActivate: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const button = ref.current;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: number | undefined;

    function pointerMoved(event: PointerEvent) {
      if (event.pointerType === 'touch') return;
      const bounds = button.getBoundingClientRect();
      const dx = Math.max(bounds.left - event.clientX, event.clientX - bounds.right, 0);
      const dy = Math.max(bounds.top - event.clientY, event.clientY - bounds.bottom, 0);
      const radius = Math.min(window.innerWidth, window.innerHeight) * .05;
      button.toggleAttribute('data-pointer-near', Math.hypot(dx, dy) <= radius);
    }

    function pointerLeft(event: PointerEvent) {
      if (!event.relatedTarget) button.removeAttribute('data-pointer-near');
    }

    function schedule() {
      window.clearTimeout(timer);
      if (reduced.matches || document.hidden) return;
      timer = window.setTimeout(() => {
        if (button.matches(':hover, :focus-visible, [data-pointer-near]')) {
          schedule();
          return;
        }
        button.dataset.gesture = gestures[Math.floor(Math.random() * gestures.length)];
      }, 12000 + Math.random() * 18000);
    }

    function reset() {
      button.removeAttribute('data-gesture');
      schedule();
    }

    window.addEventListener('pointermove', pointerMoved, { passive: true });
    window.addEventListener('pointerout', pointerLeft);
    document.addEventListener('visibilitychange', reset);
    reduced.addEventListener('change', reset);
    button.addEventListener('animationend', reset);
    schedule();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', pointerMoved);
      window.removeEventListener('pointerout', pointerLeft);
      document.removeEventListener('visibilitychange', reset);
      reduced.removeEventListener('change', reset);
      button.removeEventListener('animationend', reset);
    };
  }, []);

  return <button ref={ref} type="button" className="mode-switch mode-easter-egg" aria-label="Agent Mode" onClick={onActivate}>
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="7" width="16" height="13" rx="3"/>
      <path d={robotBody}/>
      <path className="robot-arm" d={robotArm}/>
      <path d={robotEyes} strokeWidth="2.6"/>
    </svg>
  </button>;
}
