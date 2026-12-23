import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PAGE_HTML} from '../src/webpage.js';

// Motion rules locked after the "piscando loucamente" report: the working
// indicator must never be moved/recreated per streamed chunk (reinserting a
// node restarts its CSS animations), the shimmer sweep must loop seamlessly,
// and reduced-motion must be a static pretty fallback, not a 0.01ms flicker.
test('motion: indicador nao e movido nem recriado por chunk', () => {
	assert.doesNotMatch(PAGE_HTML, /appendChild\(t\._workEl\)/);
	assert.match(PAGE_HTML, /insertBefore\(el,t\._workEl\)/);
	assert.doesNotMatch(PAGE_HTML, /class="msg working"/);
	assert.match(PAGE_HTML, /secs!==t\._workSecs/);
});

test('motion: shimmer varre continuo e sem salto no loop', () => {
	assert.match(PAGE_HTML, /background-size:200% 100%/);
	assert.match(PAGE_HTML, /-webkit-background-clip:text;background-clip:text/);
	assert.match(PAGE_HTML, /@keyframes shim\{from\{background-position:115% 0\}to\{background-position:-15% 0\}\}/);
	assert.match(PAGE_HTML, /animation:shim 2\.2s linear infinite/);
	assert.match(PAGE_HTML, /@supports not \(\(background-clip:text\)/);
});

test('motion: auditoria — sem transition all, sem animacao morta, reduced-motion estatico', () => {
	assert.doesNotMatch(PAGE_HTML, /transition:all/);
	assert.doesNotMatch(PAGE_HTML, /@keyframes (beam|metal|workring)/);
	assert.doesNotMatch(PAGE_HTML, /animation-duration:\.01ms/);
	assert.match(PAGE_HTML, /@media \(prefers-reduced-motion:reduce\)\{[^}]*animation:none!important/);
	assert.match(PAGE_HTML, /\.shimmer\{background-image:none;color:var\(--muted\);-webkit-text-fill-color:currentColor\}/);
	// Orbs: gentle opacity/transform only, negative delays = already mid-cycle.
	assert.match(PAGE_HTML, /animation:orb 1\.2s ease-in-out infinite/);
	assert.match(PAGE_HTML, /animation-delay:-\.4s/);
	// No keyframe animates layout properties.
	for (const block of PAGE_HTML.match(/@keyframes [^{]+\{[^}]*\}/g) ?? []) {
		assert.doesNotMatch(block, /\b(width|height|top|left|margin|padding):/, block);
	}
});

test('motion: indicador — bolinhas visiveis, numero com respiro, borda parada', () => {
	// Dots actually travel: 6px of vertical travel plus scale, staggered.
	assert.match(PAGE_HTML, /@keyframes orb\{0%,100%\{transform:translateY\(3px\) scale\(\.85\);opacity:\.35\}50%\{transform:translateY\(-3px\) scale\(1\.1\);opacity:1\}\}/);
	assert.match(PAGE_HTML, /\.orbs i:nth-child\(3\)\{animation-delay:-\.8s\}/);
	// Pill: fixed height, real padding (no zero-padding override gluing the
	// elapsed time to the border), stable min width, no border animation.
	assert.match(PAGE_HTML, /\.working\{[^}]*height:46px;padding:8px 22px 8px 10px/);
	assert.doesNotMatch(PAGE_HTML, /\.working\{[^}]*padding:2px 0/);
	assert.match(PAGE_HTML, /\.working \.wtime\{[^}]*min-width:4ch;text-align:right;margin-left:auto/);
	assert.doesNotMatch(PAGE_HTML, /\.working\{[^}]*animation:/);
});
