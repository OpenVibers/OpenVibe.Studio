'use strict';
/*
 * An app whose own toolbar needs a minimum width (LightCraft: data-frame-min-width on its frame's wrapper) is laid out
 * at that width and scaled down to fit a narrower frame, instead of drawing its toolbar on top of itself. LightCraft's
 * Search Photos field keeps a 190 px minimum centred on the window, so in a phone or tablet frame it covered the back,
 * forward and right-hand toolbar actions (#933, #2453; 390 px phones and 768 x 1024 tablets). The app has no interface
 * zoom its page can ask for, so the frame does it: the app sees the width it needs, the page never scrolls sideways.
 */
(function (root, factory) {
    const fit = factory();
    if (typeof module === 'object' && module.exports) module.exports = fit;
    else root.StudioFrameFit = fit;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    // Below this scale the app's controls get small: the page suggests turning a phone sideways.
    const NARROW = 0.7;

    /** The frame for a box of width x height when the app needs minWidth: its size and the scale that fits it in the box. */
    function fit(width, height, minWidth) {
        if (!(width > 0) || !(height > 0) || !(minWidth > 0)) return null;
        if (width >= minWidth) return { scale: 1, width: width, height: height, narrow: false };
        const scale = width / minWidth;
        return { scale: scale, width: minWidth, height: Math.floor(height / scale), narrow: scale < NARROW };
    }

    function apply(wrap) {
        const frame = wrap.querySelector('iframe.app-frame');
        const minWidth = Number(wrap.getAttribute('data-frame-min-width'));
        if (!frame || !(minWidth > 0)) return;
        const note = wrap.parentNode ? wrap.parentNode.querySelector('[data-role="fit-note"]') : null;
        wrap.classList.add('is-fitted');   // the wrapper keeps the frame's height, so the frame can be sized from it
        function update() {
            const size = fit(wrap.clientWidth, wrap.clientHeight, minWidth);
            if (!size) return;
            wrap.style.setProperty('--fit-scale', String(size.scale));
            wrap.style.setProperty('--fit-width', size.width + 'px');
            wrap.style.setProperty('--fit-height', size.height + 'px');
            if (note) note.hidden = !size.narrow;
        }
        update();
        if (typeof ResizeObserver === 'function') new ResizeObserver(update).observe(wrap);
        else window.addEventListener('resize', update);
    }

    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('.app-frame-wrap[data-frame-min-width]').forEach(apply);
    }

    return { fit: fit, NARROW: NARROW };
});
