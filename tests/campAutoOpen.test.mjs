import test from 'node:test';
import assert from 'node:assert/strict';
import {
  riyadhDateKey, shouldAutoOpenCamp, installCampAutoOpen,
} from '../src/timetable/campAutoOpen.js';

test('camp auto-open fires only on 2026-12-24 Asia/Riyadh', () => {
  // 00:30 Riyadh on camp day is still 2026-12-23 in UTC.
  assert.equal(riyadhDateKey(new Date('2026-12-23T21:30:00Z')), '2026-12-24');
  assert.equal(shouldAutoOpenCamp(new Date('2026-12-23T21:30:00Z')), true);
  assert.equal(shouldAutoOpenCamp(new Date('2026-12-24T11:01:00Z')), true);
  // 23:59 Riyadh camp day, then 00:01 next day: back to normal opening.
  assert.equal(shouldAutoOpenCamp(new Date('2026-12-24T20:59:00Z')), true);
  assert.equal(shouldAutoOpenCamp(new Date('2026-12-24T21:01:00Z')), false);
  assert.equal(shouldAutoOpenCamp(new Date('2026-12-23T12:00:00Z')), false);
});

function fakeDom() {
  const listeners = {};
  let observerCallback = null;
  const dom = {
    clicks: 0, blocked: false, hasButton: false,
    doc: {
      documentElement: {},
      querySelector(selector) {
        if (selector.includes('dialog')) return dom.blocked ? {} : null;
        if (selector.includes('data-camp-nav'))
          return dom.hasButton ? {click: () => { dom.clicks += 1; }} : null;
        return null;
      },
    },
    win: {
      MutationObserver: class {
        constructor(callback) { observerCallback = callback; }
        observe() {}
        disconnect() {}
      },
      addEventListener(name, fn) { listeners[name] = fn; },
      removeEventListener(name) { delete listeners[name]; },
    },
    mutate() { observerCallback?.(); },
    sessionEnded() { listeners['ops-session-ended']?.(); },
  };
  return dom;
}

test('auto-open clicks camp once per sign-in, after forced change', () => {
  const dom = fakeDom();
  const stop = installCampAutoOpen({
    doc: dom.doc, win: dom.win, now: () => new Date('2026-12-24T11:01:00Z'),
  });
  // Signed out / still loading: no nav button yet.
  dom.mutate();
  assert.equal(dom.clicks, 0);
  // Forced password change dialog is up: wait for it.
  dom.hasButton = true; dom.blocked = true; dom.mutate();
  assert.equal(dom.clicks, 0);
  // Change done, shell loaded: opens camp exactly once.
  dom.blocked = false; dom.mutate();
  assert.equal(dom.clicks, 1);
  // Navigating away / background refresh mutations never pull back.
  dom.mutate(); dom.mutate();
  assert.equal(dom.clicks, 1);
  // Logout then a fresh sign-in the same day opens camp again.
  dom.sessionEnded(); dom.mutate();
  assert.equal(dom.clicks, 2);
  stop();
});

test('auto-open never fires the day after camp', () => {
  const dom = fakeDom();
  dom.hasButton = true;
  const stop = installCampAutoOpen({
    doc: dom.doc, win: dom.win, now: () => new Date('2026-12-25T06:00:00Z'),
  });
  dom.mutate();
  assert.equal(dom.clicks, 0);
  stop();
});
