import { useEffect, useRef, useState, type RefObject } from 'react';
import { buttonHideout, headingEdge, headingVisitor, MascotEngine, peekaboo, runner, type Mascot } from '@patternity/micromascot';
import config from './microbots.config.json';
import { robotArm, robotBody, robotEyes } from './microbot-art';

const svg = 'http://www.w3.org/2000/svg';
const microbot: Mascot = {
  width: config.mascotSizePx, height: config.mascotSizePx,
  poses: {
    run: { keyframes: [{ translate: '0 0' }, { translate: '0 -1px' }, { translate: '0 0' }],
      timing: { duration: 190, iterations: Infinity } },
    walk: { keyframes: [{ rotate: '-4deg' }, { rotate: '4deg' }, { rotate: '-4deg' }],
      timing: { duration: 260, iterations: Infinity } },
    wave: { selector: '.visitor-arm', keyframes: [{ transform: 'rotate(0)' }, { transform: 'rotate(-95deg)' }, { transform: 'rotate(0)' }],
      timing: { duration: 350, iterations: 2 } },
  },
  render(document) {
    const figure = document.createElementNS(svg, 'svg');
    function append(tag: string, attributes: Record<string, string>) {
      const element = document.createElementNS(svg, tag);
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
      figure.append(element);
      return element;
    }
    for (const [name, value] of Object.entries({
      viewBox: '0 0 24 24', fill: 'none', stroke: '#454545', 'stroke-width': '1.7',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    })) figure.setAttribute(name, value);
    append('rect', { x: '4', y: '7', width: '16', height: '13', rx: '3' });
    append('path', { d: robotBody });
    const arm = append('path', { d: robotArm, class: 'visitor-arm' });
    arm.style.transformOrigin = '20px 14px';
    append('path', { d: robotEyes, 'stroke-width': '2.6' });
    return figure;
  },
};

function createMicroBotEngine() {
  const [minimumInterval, maximumInterval] = config.spawnIntervalMs;
  const engine = new MascotEngine({
    spawnInterval: [minimumInterval, maximumInterval],
    maxActiveEvents: config.maxActiveEvents,
    pointerRadius: config.pointerRadiusPx,
  });
  engine.registerMascot('microbot', microbot);
  engine.registerBehavior('run', runner({ duration: config.runnerDurationMs }));
  engine.registerBehavior('peek', peekaboo({ hold: config.peekabooHoldMs }));
  return engine;
}

export function useCatalogMicroBots(header: RefObject<HTMLElement | null>, compact: boolean) {
  useEffect(() => {
    const root = header.current;
    const menu = root?.querySelector('nav');
    const submit = root?.querySelector('[data-microbot-site="catalog-submit"]');
    if (!compact || !root || !menu || !submit) return;
    const engine = createMicroBotEngine();
    engine.registerBehavior('run-left', runner({ direction: 'left', duration: config.runnerDurationMs }));
    engine.registerHabitat({
      id: 'catalog-header-path', element: root, type: 'horizontal-path', behaviors: ['run', 'run-left'],
      geometry(_, size) {
        const button = submit.getBoundingClientRect();
        const left = Math.max(menu.getBoundingClientRect().right + 8, button.left - 120);
        const width = button.left - 8 - left;
        if (width < size.width * 4) return;
        return { left, top: button.bottom - size.height, width, height: size.height };
      },
    });
    engine.registerHabitat({
      id: 'catalog-submit-edge', element: submit, type: 'button-hideout', behaviors: ['peek'],
      geometry(anchor, size) {
        const area = buttonHideout(anchor, size);
        return area && area.left + area.width <= root.getBoundingClientRect().right ? area : undefined;
      },
    });
    engine.start();
    return () => engine.destroy();
  }, [header, compact]);
}

export function useMicroBots(hero: RefObject<HTMLElement | null>) {
  const instance = useRef<MascotEngine | null>(null);
  const preview = import.meta.env.DEV && new URLSearchParams(location.search).get('microbots') === 'preview';

  useEffect(() => {
    const root = hero.current;
    if (!root) return;
    // Only the Home route mounts this hook, and every allowed node is named and scoped here.
    const rail = root.querySelector('[data-microbot-site="blueprint-rail"]');
    const trailingButton = root.querySelector('[data-microbot-site="hero-submit-edge"]');
    const title = root.querySelector('[data-microbot-site="hero-heading"]');
    const leadIn = root.querySelector('.hero-text .eyebrow');
    const engine = createMicroBotEngine();
    engine.registerBehavior('visit', headingVisitor({ hold: config.headingVisitorHoldMs }));
    if (rail) engine.registerHabitat({ id: 'blueprint-rail', element: rail, type: 'horizontal-path', behaviors: ['run'] });
    if (trailingButton) engine.registerHabitat({
      id: 'hero-submit-edge', element: trailingButton, type: 'button-hideout', behaviors: ['peek'],
      geometry(anchor, size) {
        const area = buttonHideout(anchor, size);
        return area && area.left + area.width <= root.getBoundingClientRect().right ? area : undefined;
      },
    });
    if (title && leadIn) engine.registerHabitat({
      id: 'hero-heading', element: title, type: 'heading', behaviors: ['visit'],
      geometry(anchor, size) {
        const area = headingEdge(anchor, size);
        if (!area) return;
        const text = root.ownerDocument.createRange();
        text.selectNodeContents(leadIn);
        const left = Math.max(anchor.left, text.getBoundingClientRect().right + 10);
        return { ...area, left, width: Math.min(115, anchor.right - left) };
      },
    });

    instance.current = engine;
    if (!preview) engine.start();
    return () => {
      instance.current = null;
      engine.destroy();
    };
  }, [hero, preview]);

  return { instance, preview };
}

export function MicroBotPreview({ instance }: { instance: RefObject<MascotEngine | null> }) {
  const [message, setMessage] = useState('');
  async function trigger(habitat: string, behavior: string) {
    const event = instance.current?.trigger({ habitat, behavior });
    setMessage(event ? 'Playing…' : 'No eligible habitat. Check viewport, pointer distance and motion settings.');
    if (event) setMessage((await event.finished).status);
  }
  return <section className="panel" aria-label="MicroBot development preview">
    <h2>MicroBot development preview</h2>
    <div className="actions">
      <button className="button" onClick={() => void trigger('blueprint-rail', 'run')}>Runner · Blueprint rail</button>
      <button className="button" onClick={() => void trigger('hero-submit-edge', 'peek')}>Peekaboo · Submit button edge</button>
      <button className="button" onClick={() => void trigger('hero-heading', 'visit')}>Heading Visitor · Hero heading</button>
      <button className="button" onClick={() => instance.current?.cancelAll()}>Cancel MicroBot</button>
    </div>
    <p role="status">{message}</p>
  </section>;
}
