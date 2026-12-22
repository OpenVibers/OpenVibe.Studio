'use strict';
/*
 * An app whose own toolbar needs a minimum width (LightCraft: data-frame-min-width on its frame's wrapper) is laid out
 * at that width instead of drawing its toolbar on top of itself. LightCraft's Search Photos field keeps a 190 px minimum
 * centred on the window, so in a phone or tablet frame it covered the back, forward and right-hand toolbar actions
 * (#933, #2453; 390 px phones and 768 x 1024 tablets). The app has no narrow toolbar and no interface zoom its page can
 * ask for, so the frame does it.
 *
 * The frame is scaled down to fit only as far as the toolbar stays usable: never below MIN_SCALE, where the 28 px
 * toolbar icons are still 24 CSS px (the WCAG 2.5.8 target size) and the 13.5 px search label 12 px. A box narrower
 * than that shows part of the app at that size, and a slider above the frame (data-role="fit-pan", touch and keyboard)
 * moves it sideways; it starts on the centre, where Search Photos is. The page itself never scrolls sideways, and
 * nobody has to turn a phone.
 */
(function (root, factory) {
    const fit = factory();
    if (typeof module === 'object' && module.exports) module.exports = fit;
    else root.StudioFrameFit = fit;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const MIN_SCALE = 0.89;
    // One arrow key moves the app a tenth of the way; the slider runs from 0 (the left edge) to PAN_STEPS (the right).
    const PAN_STEPS = 100;
    const ARROW = 10;

    /**
     * The frame for a box of width x height when the app needs minWidth: the size the app is laid out at (width,
     * height), the scale it is drawn at, and how far it reaches past the box (overflow, CSS px; 0 when it fits).
     */
    function fit(width, height, minWidth) {
        if (!(width > 0) || !(height > 0) || !(minWidth > 0)) return null;
        if (width >= minWidth) return { scale: 1, width: width, height: height, overflow: 0 };
        const scale = Math.max(MIN_SCALE, width / minWidth);
        const overflow = Math.max(0, Math.ceil(minWidth * scale - width));
        return { scale: scale, width: minWidth, height: Math.floor(height / scale), overflow: overflow };
    }

    /** How far (CSS px) the app is moved left for a slider value (0..PAN_STEPS) and an overflow. */
    function panOffset(value, overflow) {
        const v = Math.min(PAN_STEPS, Math.max(0, Number(value) || 0));
        return Math.round(overflow * v / PAN_STEPS);
    }

    function apply(wrap) {
        const frame = wrap.querySelector('iframe.app-frame');
        const minWidth = Number(wrap.getAttribute('data-frame-min-width'));
        if (!frame || !(minWidth > 0)) return;
        const pan = wrap.parentNode ? wrap.parentNode.querySelector('[data-role="fit-pan"]') : null;
        const range = pan ? pan.querySelector('input[type="range"]') : null;
        wrap.classList.add('is-fitted');   // the wrapper keeps the frame's height, so the frame can be sized from it
        let overflow = 0;
        function move() {
            const value = range ? Number(range.value) : PAN_STEPS / 2;
            wrap.style.setProperty('--fit-x', String(panOffset(value, overflow)));
            if (range) {
                const at = Math.round(value);
                range.setAttribute('aria-valuetext', at <= 0 ? 'Left edge' : at >= PAN_STEPS ? 'Right edge' : at + ' % of the way to the right edge');
            }
        }
        function update() {
            const size = fit(wrap.clientWidth, wrap.clientHeight, minWidth);
            if (!size) return;
            overflow = size.overflow;
            wrap.style.setProperty('--fit-scale', String(size.scale));
            wrap.style.setProperty('--fit-width', size.width + 'px');
            wrap.style.setProperty('--fit-height', size.height + 'px');
            wrap.classList.toggle('is-panned', overflow > 0);
            if (pan) pan.hidden = overflow === 0;
            move();
        }
        if (range) {
            range.min = '0';
            range.max = String(PAN_STEPS);
            range.step = '1';
            range.addEventListener('input', move);
            range.addEventListener('keydown', function (event) {
                const by = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? ARROW
                    : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -ARROW : 0;
                if (!by || event.altKey || event.ctrlKey || event.metaKey) return;
                event.preventDefault();
                range.value = String(Math.min(PAN_STEPS, Math.max(0, Number(range.value) + by)));
                move();
            });
        }
        update();
        if (typeof ResizeObserver === 'function') new ResizeObserver(update).observe(wrap);
        else window.addEventListener('resize', update);
    }

    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('.app-frame-wrap[data-frame-min-width]').forEach(apply);
    }

    return { fit: fit, panOffset: panOffset, MIN_SCALE: MIN_SCALE, PAN_STEPS: PAN_STEPS };
});
