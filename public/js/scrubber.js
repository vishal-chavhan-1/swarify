// One pointer owner for all progress bars. Preview is independent of playback time.
export function createScrubber({ audio, seek, onPreview, onFinish }) {
  let active = null, fraction = null, frame = null;
  const ready = () => Number.isFinite(audio.duration) && audio.duration > 0;
  const paint = () => { frame = null; onPreview(); };
  const preview = (value) => {
    fraction = Math.max(0, Math.min(1, value));
    if (frame === null) frame = requestAnimationFrame(paint);
  };
  const position = (e, element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0) preview((e.clientX - rect.left) / rect.width);
  };
  const finish = (commit) => {
    if (!active) return;
    const owner = active;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    if (commit && fraction !== null) seek(fraction);
    active = null; fraction = null;
    if (owner.element.hasPointerCapture?.(owner.id)) owner.element.releasePointerCapture(owner.id);
    onFinish();
  };
  const bind = (root) => {
    const target = (e) => e.target?.closest?.('[data-scrubber]');
    root.addEventListener('pointerdown', (e) => {
      const element = target(e);
      if (!element || element.disabled || active || !ready() || !e.isPrimary || e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      element.focus({ preventScroll: true });
      active = { element, id: e.pointerId };
      element.setPointerCapture(e.pointerId);
      position(e, element);
    });
    root.addEventListener('pointermove', (e) => {
      if (!active || active.id !== e.pointerId) return;
      e.preventDefault(); position(e, active.element);
    });
    root.addEventListener('pointerup', (e) => {
      if (!active || active.id !== e.pointerId) return;
      e.preventDefault(); position(e, active.element); finish(true);
    });
    for (const event of ['pointercancel', 'lostpointercapture']) root.addEventListener(event, (e) => {
      if (active?.id === e.pointerId) finish(false);
    });
    // Native keyboard input remains accessible; no competing native pointer seeks.
    root.addEventListener('input', (e) => {
      const element = target(e);
      if (element && !active && ready()) { seek(Number(element.value) / 1000); onPreview(); }
    });
    root.addEventListener('click', (e) => {
      if (target(e)) { e.preventDefault(); e.stopPropagation(); }
    });
  };
  return {
    bind,
    get isScrubbing() { return active !== null; },
    get previewFraction() { return fraction; },
    cancel() { finish(false); },
  };
}