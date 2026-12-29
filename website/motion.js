/* 奶娃快跑官网 · 电影级滚动动效（GSAP ScrollTrigger + Lenis，全部本地内置）
 * 设计：首屏分镜入场 → 标题逐字显影 → 章节视差 → 实机画面横向胶片推进 → 下载/更新/问答逐段显影。
 * 无障碍：prefers-reduced-motion 或库加载失败时自动跳过全部动效，内容保持完全可见。 */
(() => {
  'use strict';

  const docEl = document.documentElement;
  const prefersReduced = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const hasLibs = typeof window.gsap !== 'undefined' && typeof window.ScrollTrigger !== 'undefined';
  if (!hasLibs || prefersReduced) {
    if (prefersReduced) docEl.classList.add('reduced-motion');
    window.__siteMotionReady = prefersReduced ? 'reduced' : 'unavailable';
    return;
  }

  const gsap = window.gsap;
  const ScrollTrigger = window.ScrollTrigger;
  gsap.registerPlugin(ScrollTrigger);
  docEl.classList.add('motion-ready');

  let lenis = null;
  let releaseBatchTriggers = [];

  function splitChars(el) {
    if (!el) return [];
    const label = el.textContent.replace(/\s+/g, ' ').trim();
    if (!label) return [];
    el.setAttribute('aria-label', label);
    const walk = node => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent;
        const frag = document.createDocumentFragment();
        for (const ch of text) {
          if (!ch.trim()) { frag.appendChild(document.createTextNode(ch)); continue; }
          const wrap = document.createElement('span');
          wrap.className = 'char-wrap';
          wrap.setAttribute('aria-hidden', 'true');
          const inner = document.createElement('span');
          inner.className = 'char';
          inner.textContent = ch;
          wrap.appendChild(inner);
          frag.appendChild(wrap);
        }
        node.parentNode.replaceChild(frag, node);
      } else if (node.nodeType === Node.ELEMENT_NODE && node.tagName !== 'BR') {
        Array.from(node.childNodes).forEach(walk);
      }
    };
    Array.from(el.childNodes).forEach(walk);
    return Array.from(el.querySelectorAll('.char'));
  }

  function revealBatch(batch) {
    if (!batch || !batch.length) return;
    batch.forEach(el => el.classList.add('is-revealed'));
    const firstType = batch[0].getAttribute('data-reveal') || 'up';
    const from = firstType === 'card'
      ? { opacity: 0, y: 34, scale: 0.96 }
      : { opacity: 0, y: firstType === 'footer' ? 14 : (firstType === 'strip' || firstType === 'faq' ? 18 : 26) };
    gsap.fromTo(batch, from, {
      opacity: 1, y: 0, x: 0, scale: 1,
      duration: 0.85, stagger: 0.08, ease: 'power3.out', overwrite: true,
      clearProps: 'transform',
    });
  }

  function setupSmoothScroll() {
    if (typeof window.Lenis !== 'function') return;
    lenis = new window.Lenis({
      duration: 1.15,
      easing: t => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      wheelMultiplier: 1,
      touchMultiplier: 1.15,
      autoRaf: false,
    });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add(time => lenis.raf(time * 1000));
    gsap.ticker.lagSmoothing(0);

    document.querySelectorAll('a[href^="#"]').forEach(link => {
      link.addEventListener('click', event => {
        const href = link.getAttribute('href');
        if (!href || href.length < 2) return;
        const target = document.querySelector(href);
        if (!target) return;
        event.preventDefault();
        if (href === '#top') lenis.scrollTo(0, { duration: 1.2 });
        else lenis.scrollTo(target, { offset: -74, duration: 1.25 });
      });
    });
  }

  function setupHero() {
    const hero = document.querySelector('.hero');
    if (!hero) return;
    const title = document.getElementById('hero-title');
    const chars = splitChars(title);

    gsap.set('.hero-scroll-cue', { opacity: 0 });
    const intro = gsap.timeline({ defaults: { ease: 'power3.out' }, delay: 0.08 });
    intro
      .from('.eyebrow', { y: 18, opacity: 0, duration: 0.55 })
      .from(chars, { yPercent: 118, rotate: 5, opacity: 0, duration: 0.78, stagger: 0.035 }, '-=0.28')
      .from('.lead', { y: 20, opacity: 0, duration: 0.6 }, '-=0.42')
      // 按钮带 CSS transform 过渡，必须用 fromTo 明确结束值，避免 GSAP 把过渡后的 18px 误当成原值
      .fromTo('.hero-actions .btn', { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, stagger: 0.08, ease: 'power3.out' }, '-=0.34')
      .from('.ua-hint', { opacity: 0, duration: 0.4 }, '-=0.2')
      .from('.hero-shot', { xPercent: 7, y: 18, rotate: 4, opacity: 0, scale: 0.95, duration: 0.95 }, '-=0.9')
      .from('.hero-shot figcaption', { opacity: 0, y: 8, duration: 0.4 }, '-=0.3')
      .to('.hero-scroll-cue', { opacity: 1, duration: 0.5 }, '-=0.2');

    if (window.matchMedia('(pointer: fine)').matches) {
      gsap.to('.hero-aura', {
        x: -46, y: 34, scale: 1.08, duration: 7, ease: 'sine.inOut', yoyo: true, repeat: -1,
      });
    }

    gsap.to('.hero-copy', {
      yPercent: -10, opacity: 0.15, ease: 'none',
      scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: true },
    });
    gsap.fromTo('.hero-shot img', { scale: 1, yPercent: -3 }, {
      scale: 1.1, yPercent: 5, ease: 'none',
      scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: true },
    });
    gsap.to('.hero-scroll-cue', {
      opacity: 0, y: 10, ease: 'none',
      scrollTrigger: { trigger: hero, start: '18% top', end: '42% top', scrub: true },
    });
  }

  function setupHeadings() {
    document.querySelectorAll('.section-head h2').forEach(heading => {
      const chars = splitChars(heading);
      if (!chars.length) return;
      gsap.from(chars, {
        yPercent: 112, opacity: 0, duration: 0.78, stagger: 0.03, ease: 'power3.out',
        scrollTrigger: { trigger: heading, start: 'top 88%', once: true },
      });
    });
  }

  function setupReveals() {
    const items = gsap.utils.toArray('[data-reveal]');
    if (!items.length) return;
    ScrollTrigger.batch(items, {
      start: 'top 90%',
      once: true,
      interval: 0.08,
      batchMax: 6,
      onEnter: batch => revealBatch(batch),
    });
  }

  function setupReleaseReveals() {
    releaseBatchTriggers.forEach(trigger => { try { trigger.kill(); } catch (e) {} });
    releaseBatchTriggers = [];
    const cards = gsap.utils.toArray('#release-list .release-card');
    if (!cards.length) return;
    cards.forEach(card => {
      if (!card.hasAttribute('data-reveal')) card.setAttribute('data-reveal', 'release');
      card.classList.remove('is-revealed');
    });
    releaseBatchTriggers = ScrollTrigger.batch(cards, {
      start: 'top 92%',
      once: true,
      interval: 0.06,
      batchMax: 6,
      onEnter: batch => revealBatch(batch),
    });
    ScrollTrigger.refresh();
  }

  function setupFilmStrip() {
    const section = document.querySelector('.section-cinema');
    const wrap = document.getElementById('film-wrap');
    const track = document.getElementById('film-track');
    const frames = gsap.utils.toArray('.film-frame');
    if (!section || !wrap || !track || !frames.length) return;

    const indexEl = document.getElementById('film-index');
    const progressEl = document.getElementById('film-progress');
    let lastIdx = 0;

    const mm = gsap.matchMedia();
    mm.add('(min-width: 900px)', () => {
      const distance = () => Math.max(0, track.scrollWidth - wrap.clientWidth);
      const scrollLength = () => Math.max(window.innerHeight * 0.75, distance() * 1.12);
      const tween = gsap.to(track, {
        x: () => -distance(),
        ease: 'none',
        scrollTrigger: {
          trigger: section,
          start: 'top top',
          end: () => '+=' + scrollLength(),
          pin: true,
          scrub: 0.6,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onUpdate: self => {
            const p = Math.max(0, Math.min(1, self.progress));
            if (progressEl) progressEl.style.transform = 'scaleX(' + p.toFixed(3) + ')';
            const idx = Math.min(frames.length, Math.max(1, Math.round(p * (frames.length - 1)) + 1));
            if (idx !== lastIdx && indexEl) {
              lastIdx = idx;
              indexEl.textContent = String(idx).padStart(2, '0') + ' / ' + String(frames.length).padStart(2, '0');
            }
          },
        },
      });

      frames.forEach(frame => {
        const img = frame.querySelector('img');
        if (img) {
          gsap.fromTo(img, { xPercent: -5, scale: 1.12 }, {
            xPercent: 5, scale: 1.06, ease: 'none',
            scrollTrigger: { trigger: frame, containerAnimation: tween, start: 'left right', end: 'right left', scrub: true },
          });
        }
        gsap.from(frame, {
          y: 44, opacity: 0, rotateY: 5, transformPerspective: 1000, duration: 0.85, ease: 'power3.out',
          scrollTrigger: { trigger: frame, containerAnimation: tween, start: 'left 90%', once: true },
        });
      });

      return () => {
        gsap.set(track, { clearProps: 'transform' });
        if (progressEl) progressEl.style.transform = 'scaleX(0)';
        if (indexEl) indexEl.textContent = '01 / ' + String(frames.length).padStart(2, '0');
        lastIdx = 0;
      };
    });

    mm.add('(max-width: 899px)', () => {
      frames.forEach(frame => {
        const img = frame.querySelector('img');
        gsap.from(frame, {
          y: 38, opacity: 0, duration: 0.85, ease: 'power3.out',
          scrollTrigger: { trigger: frame, start: 'top 88%', once: true },
        });
        if (img) {
          gsap.fromTo(img, { yPercent: -4, scale: 1.08 }, {
            yPercent: 4, scale: 1.08, ease: 'none',
            scrollTrigger: { trigger: frame, start: 'top bottom', end: 'bottom top', scrub: true },
          });
        }
      });
    });
  }

  function setupTimeline() {
    const line = document.querySelector('.timeline-line');
    const wrap = document.querySelector('.release-wrap');
    if (!line || !wrap) return;
    gsap.fromTo(line, { scaleY: 0 }, {
      scaleY: 1, ease: 'none',
      scrollTrigger: { trigger: wrap, start: 'top 80%', end: 'bottom 68%', scrub: 0.4 },
    });
  }

  function setupChapters() {
    const dots = Array.from(document.querySelectorAll('[data-chapter-dot]'));
    if (!dots.length) return;
    const rail = document.querySelector('.chapter-rail');
    const setActive = name => {
      dots.forEach(dot => dot.classList.toggle('is-active', dot.getAttribute('data-chapter-dot') === name));
      if (rail) rail.classList.toggle('is-dark', name === 'shots');
    };
    document.querySelectorAll('[data-chapter]').forEach(section => {
      const name = section.getAttribute('data-chapter');
      ScrollTrigger.create({
        trigger: section,
        start: 'top 55%',
        end: 'bottom 55%',
        onToggle: self => { if (self.isActive) setActive(name); },
      });
    });
  }

  function setupProgressBar() {
    const bar = document.getElementById('scroll-progress-bar');
    if (!bar) return;
    gsap.to(bar, {
      scaleX: 1, ease: 'none',
      scrollTrigger: { trigger: docEl, start: 'top top', end: 'bottom bottom', scrub: 0.3 },
    });
  }

  function refresh() {
    ScrollTrigger.refresh();
  }

  function init() {
    try {
      setupSmoothScroll();
      setupHero();
      setupHeadings();
      setupReveals();
      setupReleaseReveals();
      setupFilmStrip();
      setupTimeline();
      setupChapters();
      setupProgressBar();

      window.addEventListener('naiwa-site-releases-updated', setupReleaseReveals);
      window.addEventListener('load', () => setTimeout(refresh, 80));
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => setTimeout(refresh, 80)).catch(() => {});
      window.addEventListener('resize', () => setTimeout(refresh, 150), { passive: true });
      window.NaiwaSiteMotion = { refresh, scrollTo: target => (lenis ? lenis.scrollTo(target) : null) };
      window.__siteMotionReady = true;
    } catch (err) {
      // 任何异常都回退到静态可见页面，绝不把内容留在隐藏状态
      docEl.classList.remove('motion-ready');
      if (lenis) { try { lenis.destroy(); } catch (e) {} }
      window.__siteMotionReady = 'error';
      console.warn('Site motion disabled:', err);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
