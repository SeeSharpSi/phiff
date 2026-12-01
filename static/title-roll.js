(() => {
	if (window.__worshipTitleRollLoaded) return;
	window.__worshipTitleRollLoaded = true;

	const MAX_DURATION = 2250;
	const FADE_DURATION = 900;
	const FADE_START_DELAY = 200;
	const FADE_STAGGER = 100;
	const FADE_STAGGER_MAX = 900;
	const FADE_LOAD_LIMIT = 4000;
	const LETTER_STAGGER = 200;
	const BOUNCE_SPREAD = 60;
	const BOUNCE_ACCELERATION = 420;
	const BOUNCE_IMPULSE = 120;
	const BOUNCE_RESTITUTION = 0.3;
	const BOUNCE_MAX_VELOCITY = 600;
	const BOUNCE_VIEWPORT_MARGIN = 8;
	const BOUNCE_REBOUND = 20;
	const FONT_STEP_MIN = -2;
	const FONT_STEP_MAX = 6;
	const FONT_STORAGE_KEY = "worship.lyricsFontStep";
	const ALPHABETS = {
		lower: " abcdefghijklmnopqrstuvwxyz",
		upper: " ABCDEFGHIJKLMNOPQRSTUVWXYZ",
	};
	const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
	const intro = window.__worshipIntro;
	const activeControllers = [];
	const activeBounces = [];
	let motionEnabled = !motionQuery.matches;
	let songFadesInitialized = false;
	let songFadeAnimations = [];
	let songFadeLoadTimer = 0;
	let songFadeLoadPlay = null;
	let songFadePending = false;
	let songFadesStarted = false;
	let pendingEntrance = false;
	let focusAfterSettle = false;

	const readStoredFontStep = () => {
		try {
			const raw = window.localStorage.getItem(FONT_STORAGE_KEY);
			if (raw === null) return 0;
			const stored = Number.parseInt(raw, 10);
			if (!Number.isInteger(stored)) return 0;
			return Math.min(FONT_STEP_MAX, Math.max(FONT_STEP_MIN, stored));
		} catch (error) {
			return 0;
		}
	};
	let fontStep = readStoredFontStep();
	let pinnedSlider = null;

	const settleIntro = () => {
		if (typeof intro?.ready === "function") intro.ready();
		document.documentElement.classList.remove("motion-pending");
	};

	const failIntro = () => {
		if (typeof intro?.fail === "function") intro.fail();
		document.documentElement.classList.remove("motion-pending");
	};

	const remember = (host, controller) => {
		activeControllers.push({ host, controller });
	};

	const destroyDisconnected = () => {
		for (let index = activeControllers.length - 1; index >= 0; index--) {
			const item = activeControllers[index];
			if (item.host.isConnected) continue;
			item.controller.destroy();
			activeControllers.splice(index, 1);
		}
		for (let index = activeBounces.length - 1; index >= 0; index--) {
			const item = activeBounces[index];
			if (item.title.isConnected) continue;
			item.destroy();
			activeBounces.splice(index, 1);
		}
		for (let index = songFadeAnimations.length - 1; index >= 0; index--) {
			const animation = songFadeAnimations[index];
			if (animation.effect?.target?.isConnected) continue;
			animation.cancel();
			songFadeAnimations.splice(index, 1);
		}
	};

	const stopTitleRolls = () => {
		for (let index = activeControllers.length - 1; index >= 0; index--) {
			activeControllers[index].controller.destroy();
			activeControllers.splice(index, 1);
		}
		for (const slot of document.querySelectorAll(".title-slot.is-rolling")) {
			slot.classList.remove("is-rolling");
		}
	};

	const stopTitleBounces = () => {
		for (const item of activeBounces) item.cancel();
	};

	const stopTitleMotion = () => {
		stopTitleRolls();
		stopTitleBounces();
	};

	// Sample the same critically damped curve the header used before: it
	// starts at zero velocity, settles without overshoot and needs no refresh.
	const titleRollFrames = (index) => {
		const steps = 48;
		const frames = [];
		for (let step = 0; step <= steps; step++) {
			const progress = step / steps;
			const position =
				step === steps
					? index
					: index * (1 - (1 + 10 * progress) * Math.exp(-10 * progress));
			frames.push({
				offset: progress,
				transform: `translateY(${(-position * 100).toFixed(4)}%)`,
			});
		}
		return frames;
	};

	const createTitleReel = (letter, target, charset, duration) => {
		const index = Math.max(0, charset.indexOf(target));
		const slot = letter.closest(".title-slot") ?? letter;
		const reel = document.createElement("span");
		reel.className = "title-reel";
		reel.setAttribute("aria-hidden", "true");
		const track = document.createElement("span");
		track.className = "title-track";
		for (let faceIndex = 0; faceIndex <= index; faceIndex++) {
			const face = document.createElement("span");
			face.className = "title-face";
			face.style.setProperty("--title-face-index", String(faceIndex));
			face.textContent = charset[faceIndex] ?? target;
			track.append(face);
		}
		reel.append(track);
		letter.replaceChildren(reel);

		let animation = null;
		const finish = () => {
			if (animation) {
				animation.onfinish = null;
				animation.cancel();
				animation = null;
			}
			letter.replaceChildren();
			slot.classList.remove("is-rolling");
		};
		return {
			start(delay) {
				if (duration <= 0 || index === 0) {
					finish();
					return;
				}
				animation = track.animate(titleRollFrames(index), {
					duration,
					delay,
					easing: "linear",
					fill: "both",
				});
				animation.onfinish = finish;
			},
			destroy() {
				finish();
			},
		};
	};

	const initTitleBounce = (title) => {
		if (title.dataset.bounceInitialized) return;
		const slots = [...title.querySelectorAll(".title-slot")];
		if (!slots.length) return;

		const trigger = document.createElement("button");
		trigger.type = "button";
		trigger.className = "title-roll-trigger";
		trigger.setAttribute("aria-label", "Bounce the Songs heading");
		trigger.append(...slots);
		title.replaceChildren(trigger);
		title.dataset.bounceInitialized = "true";

		const offsets = slots.map((_, index) =>
			slots.length === 1 ? 0 : (index / (slots.length - 1)) * 2 - 1,
		);
		let spread = 0;
		let velocity = 0;
		let limit = BOUNCE_SPREAD;
		let frame = 0;
		let lastTime = 0;

		const clear = () => {
			for (const slot of slots) {
				slot.style.removeProperty("translate");
				slot.style.removeProperty("will-change");
			}
		};

		const cancel = () => {
			if (frame) cancelAnimationFrame(frame);
			frame = 0;
			spread = 0;
			velocity = 0;
			lastTime = 0;
			clear();
		};

		const measureLimit = () => {
			const rect = trigger.getBoundingClientRect();
			const viewport = document.documentElement.clientWidth || window.innerWidth;
			return Math.max(
				0,
				Math.min(
					BOUNCE_SPREAD,
					rect.left - BOUNCE_VIEWPORT_MARGIN,
					viewport - BOUNCE_VIEWPORT_MARGIN - rect.right,
				),
			);
		};

		const step = (time) => {
			frame = 0;
			if (!motionEnabled || !title.isConnected || !trigger.isConnected) {
				cancel();
				return;
			}
			const delta = lastTime ? Math.min((time - lastTime) / 1000, 0.05) : 1 / 60;
			lastTime = time;
			if (spread > 0) velocity -= BOUNCE_ACCELERATION * delta;
			spread += velocity * delta;
			if (spread <= 0) {
				spread = 0;
				if (velocity < 0) {
					velocity = -velocity * BOUNCE_RESTITUTION;
					if (velocity < BOUNCE_REBOUND) velocity = 0;
				}
			} else if (spread >= limit) {
				spread = limit;
				if (velocity > 0) velocity = 0;
			}
			if (velocity > BOUNCE_MAX_VELOCITY) velocity = BOUNCE_MAX_VELOCITY;
			if (spread === 0 && velocity === 0) {
				clear();
				lastTime = 0;
				return;
			}
			slots.forEach((slot, index) => {
				slot.style.translate = `${(spread * offsets[index]).toFixed(2)}px`;
				slot.style.willChange = "translate";
			});
			frame = requestAnimationFrame(step);
		};

		const tap = () => {
			if (!motionEnabled || !trigger.isConnected) return;
			limit = measureLimit();
			velocity = Math.min(
				BOUNCE_MAX_VELOCITY,
				Math.max(0, velocity) + BOUNCE_IMPULSE,
			);
			if (!frame) {
				lastTime = 0;
				frame = requestAnimationFrame(step);
			}
		};

		trigger.addEventListener("click", tap);
		const entry = {
			title,
			cancel,
			setEnabled(enabled) {
				if (enabled) trigger.removeAttribute("aria-disabled");
				else trigger.setAttribute("aria-disabled", "true");
				if (!enabled) cancel();
			},
			destroy() {
				cancel();
				trigger.removeEventListener("click", tap);
			},
		};
		entry.setEnabled(motionEnabled);
		activeBounces.push(entry);
	};

	const startTitleEntrance = () => {
		const title = document.querySelector("[data-rolling-title]");
		if (!title || !motionEnabled) return;
		if (title.querySelector(".title-slot.is-rolling")) return;

		const letters = [...title.querySelectorAll("[data-letter]")];
		if (!letters.length) {
			failIntro();
			return;
		}
		const slots = letters.map(
			(letter) => letter.closest(".title-slot") ?? letter,
		);
		for (const slot of slots) slot.classList.add("is-rolling");

		const items = letters.map((element) => {
			const target = element.dataset.letter;
			const charset =
				target === target.toLowerCase() ? ALPHABETS.lower : ALPHABETS.upper;
			return { element, target, charset, index: charset.indexOf(target) };
		});
		const maxIndex = Math.max(...items.map((item) => item.index), 1);

		const controllers = [];
		try {
			for (const item of items) {
				const controller = createTitleReel(
					item.element,
					item.target,
					item.charset,
					Math.round((MAX_DURATION * item.index) / maxIndex),
				);
				controllers.push({ host: item.element, controller });
			}
			controllers.forEach((item, index) =>
				item.controller.start(index * LETTER_STAGGER),
			);
			for (const item of controllers) remember(item.host, item.controller);
		} catch (error) {
			for (const item of controllers) item.controller.destroy();
			for (const slot of slots) slot.classList.remove("is-rolling");
			failIntro();
		}
	};

	const initTitle = (animateEntrance) => {
		const title = document.querySelector("[data-rolling-title]");
		if (!title || title.dataset.rollingInitialized) return;
		title.dataset.rollingInitialized = "true";
		if (motionEnabled) initTitleBounce(title);
		if (!animateEntrance || !motionEnabled || document.hidden) return;
		startTitleEntrance();
	};

	const stopSongFadeWait = () => {
		if (songFadeLoadTimer) clearTimeout(songFadeLoadTimer);
		songFadeLoadTimer = 0;
		if (songFadeLoadPlay) window.removeEventListener("load", songFadeLoadPlay);
		songFadeLoadPlay = null;
	};

	const startSongFades = () => {
		if (!songFadePending || songFadesStarted || document.hidden) return;
		if (!motionEnabled) {
			cancelSongFades();
			return;
		}
		songFadePending = false;
		songFadesStarted = true;
		for (const animation of songFadeAnimations) {
			animation.currentTime = 0;
			animation.play();
		}
	};

	const initSongFades = () => {
		if (songFadesInitialized) return;
		songFadesInitialized = true;
		const animations = [];
		const entries = [...document.querySelectorAll(".song-list li")];
		try {
			entries.forEach((entry, entryIndex) => {
				const box = entry.querySelector(".song-link");
				if (!box) return;
				const color = getComputedStyle(box).borderTopColor;
				const animation = box.animate(
					[
						{
							borderTopColor: "transparent",
							borderRightColor: "transparent",
							borderBottomColor: "transparent",
							borderLeftColor: "transparent",
						},
						{
							borderTopColor: color,
							borderRightColor: color,
							borderBottomColor: color,
							borderLeftColor: color,
						},
					],
					{
						duration: FADE_DURATION,
						delay:
							FADE_START_DELAY +
							Math.min(entryIndex * FADE_STAGGER, FADE_STAGGER_MAX),
						easing: "ease-out",
						fill: "backwards",
					},
				);
				animations.push(animation);
				animation.pause();
			});
		} catch (error) {
			for (const animation of animations) animation.cancel();
			songFadeAnimations = [];
			return;
		}
		songFadeAnimations = animations;
		const play = () => {
			stopSongFadeWait();
			if (!motionEnabled) return;
			songFadePending = true;
			startSongFades();
		};
		if (document.readyState === "complete") play();
		else {
			songFadeLoadPlay = play;
			window.addEventListener("load", play, { once: true });
			songFadeLoadTimer = setTimeout(() => {
				songFadeLoadTimer = 0;
				songFadeLoadPlay = null;
				cancelSongFades();
			}, FADE_LOAD_LIMIT);
		}
	};

	const cancelSongFades = () => {
		stopSongFadeWait();
		songFadePending = false;
		songFadesStarted = false;
		for (const animation of songFadeAnimations) animation.cancel();
		songFadeAnimations = [];
	};

	const lyricsMirror = () =>
		document.querySelector("#song-lyrics .lyrics-mirror");

	const syncLyricsMirror = () => {
		const mirror = lyricsMirror();
		const toggle = document.querySelector("#show-chords");
		if (!mirror || !toggle) return;
		// The mirror always holds the opposite chord state, so the shared grid
		// row keeps the larger of the compact and full lyrics heights.
		mirror.classList.toggle("chords-hidden", toggle.checked);
	};

	const ensureLyricsMirror = () => {
		const container = document.querySelector("#song-lyrics");
		const selected = document.querySelector(
			"#song-lyrics .lyrics.is-selected:not(.lyrics-mirror)",
		);
		const toggle = document.querySelector("#show-chords");
		if (!container || !selected || !toggle) {
			lyricsMirror()?.remove();
			return;
		}
		const key = selected.dataset.lyricsKey ?? "";
		const mirror = lyricsMirror();
		if (mirror?.dataset.mirrorFor === key && mirror.parentElement === container) {
			syncLyricsMirror();
			return;
		}
		const next = selected.cloneNode(true);
		next.classList.remove("is-selected");
		next.classList.add("lyrics-mirror");
		next.removeAttribute("data-lyrics-key");
		next.dataset.mirrorFor = key;
		next.setAttribute("aria-hidden", "true");
		next.setAttribute("inert", "");
		next.classList.toggle("chords-hidden", toggle.checked);
		mirror?.remove();
		selected.after(next);
	};

	const syncChordVisibility = () => {
		const toggle = document.querySelector("#show-chords");
		if (!toggle) return;
		for (const lyrics of document.querySelectorAll(
			"#song-lyrics .lyrics:not(.lyrics-mirror)",
		)) {
			lyrics.classList.toggle("chords-hidden", !toggle.checked);
		}
		syncLyricsMirror();
	};

	const updateSongURL = () => {
		const selector = document.querySelector("#song-key");
		const capo = document.querySelector("#song-capo");
		const capoOn = document.querySelector("#capo-on");
		const toggle = document.querySelector("#show-chords");
		const url = new URL(window.location.href);
		if (selector) url.searchParams.set("key", selector.value);
		if (capo) {
			const fallback = Number.parseInt(capo.dataset.capoDefault ?? "0", 10);
			const value = Number.parseInt(capo.value, 10);
			if (Number.isInteger(fallback) && value === fallback) {
				url.searchParams.delete("capo");
			} else {
				url.searchParams.set("capo", capo.value);
			}
		}
		if (capoOn?.checked) url.searchParams.set("capoOn", "on");
		else url.searchParams.delete("capoOn");
		if (toggle?.checked) url.searchParams.set("chords", "on");
		else url.searchParams.delete("chords");
		window.history.replaceState(window.history.state, "", url);
	};

	const selectKey = (key) => {
		for (const lyrics of document.querySelectorAll(
			"#song-lyrics .lyrics[data-lyrics-key]:not(.lyrics-mirror)",
		)) {
			lyrics.classList.toggle("is-selected", lyrics.dataset.lyricsKey === key);
		}
		ensureLyricsMirror();
	};

	const selectedPitch = () => {
		const selector = document.querySelector("#song-key");
		if (!selector || selector.selectedIndex < 0) return null;
		return selector.selectedIndex;
	};

	const capoFret = () => {
		const capo = document.querySelector("#song-capo");
		const value = Number.parseInt(capo?.value ?? "", 10);
		return Number.isInteger(value) ? value : 0;
	};

	// The key selector always shows the sounding key. With the capo applied,
	// the displayed chord shapes sit a fret lower per capo step.
	const shapeKey = () => {
		const selector = document.querySelector("#song-key");
		if (!selector) return null;
		const capoOn = document.querySelector("#capo-on")?.checked === true;
		if (!capoOn) return selector.value;
		const pitch = selectedPitch();
		if (pitch === null) return selector.value;
		const shapePitch = ((pitch - capoFret()) % 12 + 12) % 12;
		const article = document.querySelector(
			`#song-lyrics .lyrics[data-lyrics-pitch="${shapePitch}"]:not(.lyrics-mirror)`,
		);
		return article?.dataset.lyricsKey ?? null;
	};

	const selectShape = () => {
		const key = shapeKey();
		if (key) selectKey(key);
	};

	const hideKeySubmit = (form) => {
		const submit = form?.querySelector("[data-native-submit]");
		if (submit) submit.hidden = true;
	};
	const initKeySelector = () => {
		const selector = document.querySelector("#song-key");
		if (!selector) return;
		selectShape();
		const form = selector.closest("form.key-form");
		if (form && !form.dataset.bound) {
			form.dataset.bound = "true";
			form.addEventListener("submit", (event) => {
				event.preventDefault();
				selectShape();
				syncChordVisibility();
				updateSongURL();
			});
		}
		if (form) hideKeySubmit(form);
		if (selector.dataset.bound) return;
		selector.dataset.bound = "true";
		selector.addEventListener("change", () => {
			selectShape();
			updateSongURL();
		});
	};

	const initCapoSelector = () => {
		const capo = document.querySelector("#song-capo");
		const capoOn = document.querySelector("#capo-on");
		const updateCapo = () => {
			selectShape();
			updateSongURL();
		};
		if (capo && !capo.dataset.bound) {
			capo.dataset.bound = "true";
			capo.addEventListener("change", updateCapo);
		}
		if (capoOn && !capoOn.dataset.bound) {
			capoOn.dataset.bound = "true";
			capoOn.addEventListener("change", updateCapo);
		}
	};

	const applyFontStep = () => {
		const lyrics = document.querySelector("#song-lyrics");
		if (!lyrics) return;
		lyrics.dataset.fontStep = String(fontStep);
		lyrics.style.setProperty("--lyrics-size", `${1 + fontStep / 10}em`);
		for (const slider of document.querySelectorAll("[data-font-slider]")) {
			const value = String(fontStep);
			if (slider.value !== value) slider.value = value;
		}
	};

	const persistFontStep = () => {
		try {
			window.localStorage.setItem(FONT_STORAGE_KEY, String(fontStep));
		} catch (error) {}
	};

	const clampFontStep = (value) =>
		Math.min(FONT_STEP_MAX, Math.max(FONT_STEP_MIN, value));

	const setFontStepFromSlider = (slider) => {
		const value = Number.parseInt(slider.value, 10);
		if (!Number.isInteger(value)) return;
		const next = clampFontStep(value);
		if (next === fontStep) return;
		fontStep = next;
		applyFontStep();
		persistFontStep();
	};

	const clearPinnedControls = (controls) => {
		controls.classList.remove("is-pinned");
		for (const property of [
			"--font-slider-pin-top",
			"--font-slider-pin-left",
			"--font-slider-pin-width",
			"--font-slider-pin-height",
		]) {
			controls.style.removeProperty(property);
		}
		if (controls.style.length === 0) controls.removeAttribute("style");
	};

	const unpinFontSlider = () => {
		if (!pinnedSlider) return;
		const { input, controls, placeholder, pointerId } = pinnedSlider;
		pinnedSlider = null;
		clearPinnedControls(controls);
		placeholder.hidden = true;
		placeholder.style.removeProperty("width");
		placeholder.style.removeProperty("height");
		if (placeholder.style.length === 0) placeholder.removeAttribute("style");
		if (input.hasPointerCapture?.(pointerId)) {
			try {
				input.releasePointerCapture(pointerId);
			} catch (error) {}
		}
	};

	const pinFontSlider = (input, event) => {
		if (pinnedSlider) return;
		if (event.button !== 0 || event.isPrimary === false) return;
		const controls = input.closest("[data-font-controls]");
		const placeholder = controls?.parentElement?.querySelector(
			"[data-font-slider-placeholder]",
		);
		if (!controls || !placeholder) return;
		const rect = controls.getBoundingClientRect();
		if (rect.width === 0 || rect.height === 0) return;
		pinnedSlider = { input, controls, placeholder, pointerId: event.pointerId };
		placeholder.style.width = `${rect.width}px`;
		placeholder.style.height = `${rect.height}px`;
		placeholder.hidden = false;
		controls.style.setProperty("--font-slider-pin-top", `${rect.top}px`);
		controls.style.setProperty("--font-slider-pin-left", `${rect.left}px`);
		controls.style.setProperty("--font-slider-pin-width", `${rect.width}px`);
		controls.style.setProperty("--font-slider-pin-height", `${rect.height}px`);
		controls.classList.add("is-pinned");
		try {
			input.setPointerCapture(event.pointerId);
		} catch (error) {}
	};

	const clearFontSliderPin = () => {
		unpinFontSlider();
		for (const controls of document.querySelectorAll(".font-controls.is-pinned")) {
			clearPinnedControls(controls);
		}
		for (const placeholder of document.querySelectorAll(
			"[data-font-slider-placeholder]",
		)) {
			placeholder.hidden = true;
			placeholder.style.removeProperty("width");
			placeholder.style.removeProperty("height");
			if (placeholder.style.length === 0) placeholder.removeAttribute("style");
		}
	};

	const revealFontControls = () => {
		const controls = document.querySelector("[data-font-controls]");
		if (controls) controls.hidden = false;
	};

	const hideChordOnlySubmit = () => {
		const form = document.querySelector("form.key-form");
		if (!form || form.querySelector("#song-key")) return;
		const submit = form.querySelector("[data-native-submit]");
		if (submit) submit.hidden = true;
	};

	const hideTagSubmit = () => {
		if (!window.htmx || typeof window.htmx.ajax !== "function") return;
		const form = document.querySelector(".tag-filter-form");
		const submit = form?.querySelector("[data-native-submit]");
		if (submit) submit.hidden = true;
	};

	const init = (animateTitle) => {
		clearFontSliderPin();
		destroyDisconnected();
		syncChordVisibility();
		initKeySelector();
		initCapoSelector();
		ensureLyricsMirror();
		hideChordOnlySubmit();
		hideTagSubmit();
		applyFontStep();
		revealFontControls();
		initTitle(animateTitle);
	};

	const startPendingEntrance = () => {
		if (!pendingEntrance || document.hidden) return;
		pendingEntrance = false;
		try {
			if (
				!motionEnabled ||
				!document.documentElement.classList.contains("motion-pending")
			) {
				settleIntro();
				return;
			}
			startTitleEntrance();
			settleIntro();
			initSongFades();
		} catch (error) {
			pendingEntrance = false;
			stopTitleRolls();
			cancelSongFades();
			failIntro();
		}
	};

	const boot = () => {
		const gatePending = document.documentElement.classList.contains("motion-pending");
		let allowEntrance = motionEnabled && gatePending;
		if (allowEntrance && document.hidden) {
			pendingEntrance = true;
			allowEntrance = false;
		}
		try {
			init(allowEntrance);
			if (!pendingEntrance) settleIntro();
			if (allowEntrance) initSongFades();
		} catch (error) {
			pendingEntrance = false;
			stopTitleRolls();
			cancelSongFades();
			failIntro();
		}
	};

	const handleMotionChange = (event) => {
		motionEnabled = !event.matches;
		if (!motionEnabled) {
			settleIntro();
			stopTitleRolls();
			cancelSongFades();
			for (const item of activeBounces) item.setEnabled(false);
			return;
		}
		for (const item of activeBounces) item.setEnabled(true);
		const title = document.querySelector("[data-rolling-title]");
		if (title) initTitleBounce(title);
	};

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", boot, { once: true });
	} else {
		boot();
	}
	motionQuery.addEventListener("change", handleMotionChange);
	document.addEventListener("visibilitychange", () => {
		if (document.hidden) return;
		startSongFades();
		startPendingEntrance();
	});
	document.addEventListener("change", (event) => {
		if (event.target instanceof HTMLInputElement && event.target.id === "show-chords") {
			syncChordVisibility();
			updateSongURL();
		}
	});
	document.addEventListener("input", (event) => {
		const slider = event.target.closest?.("[data-font-slider]");
		if (!slider) return;
		setFontStepFromSlider(slider);
	});
	document.addEventListener("pointerdown", (event) => {
		const slider = event.target.closest?.("[data-font-slider]");
		if (!slider) return;
		pinFontSlider(slider, event);
	});
	const endFontSliderPin = (event) => {
		if (!pinnedSlider) return;
		if (event.pointerId !== undefined && event.pointerId !== pinnedSlider.pointerId) {
			return;
		}
		if (event.type === "lostpointercapture" && event.target !== pinnedSlider.input) {
			return;
		}
		unpinFontSlider();
	};
	document.addEventListener("pointerup", endFontSliderPin);
	document.addEventListener("pointercancel", endFontSliderPin);
	document.addEventListener("lostpointercapture", endFontSliderPin, true);
	document.addEventListener(
		"focusout",
		(event) => {
			if (pinnedSlider && event.target === pinnedSlider.input) unpinFontSlider();
		},
		true,
	);
	window.addEventListener("blur", () => {
		if (pinnedSlider) unpinFontSlider();
	});
	const clearNavError = () => {
		for (const element of document.querySelectorAll("[data-nav-error]")) {
			element.remove();
		}
	};
	const retryPathFor = (ctx) => {
		let url;
		try {
			url = new URL(ctx?.request?.action ?? "", location.href);
		} catch (error) {
			return "";
		}
		const source = ctx?.sourceElement;
		if (source instanceof HTMLFormElement && source.method.toLowerCase() === "get") {
			url.search = "";
			try {
				for (const [key, value] of new FormData(source)) {
					if (typeof value === "string") url.searchParams.append(key, value);
				}
			} catch (error) {}
		}
		if (url.origin !== location.origin) return "";
		return url.pathname + url.search + url.hash;
	};
	const showNavError = (ctx) => {
		clearNavError();
		const content = document.querySelector("#content") ?? document.body;
		if (!content) return;
		const box = document.createElement("div");
		box.className = "nav-status";
		box.dataset.navError = "";
		box.setAttribute("role", "alert");
		const message = document.createElement("p");
		message.textContent =
			"Couldn't load the requested page. Check your connection and try again.";
		box.append(message);
		const retryPath = retryPathFor(ctx);
		if (retryPath) {
			const retry = document.createElement("a");
			retry.href = retryPath;
			retry.textContent = "Try again";
			box.append(retry);
		}
		content.prepend(box);
	};
	const focusPageHeading = () => {
		if (!focusAfterSettle) return;
		focusAfterSettle = false;
		const heading = document.querySelector("[data-page-heading]");
		if (heading instanceof HTMLElement) heading.focus({ preventScroll: true });
	};
	document.addEventListener(
		"click",
		(event) => {
			if (!(event.target instanceof Element)) return;
			if (event.button !== 0) return;
			if (!(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
				return;
			}
			const link = event.target.closest("a[href]");
			if (!link) return;
			event.stopPropagation();
		},
		true,
	);
	const refresh = () => {
		try {
			init(motionEnabled);
		} catch (error) {
			stopTitleRolls();
			failIntro();
		}
	};
	const navigationSource = (event) => {
		const source =
			event.detail?.elt ??
			event.detail?.ctx?.sourceElement ??
			event.target;
		if (!(source instanceof Element)) return null;
		return source.closest(".song-link, .home-link");
	};
	document.addEventListener("htmx:before:request", (event) => {
		clearNavError();
		if (!navigationSource(event)) return;
		stopTitleMotion();
		cancelSongFades();
	});
	document.addEventListener("htmx:before:history:restore", () => {
		stopTitleMotion();
		cancelSongFades();
	});
	document.addEventListener("htmx:response:error", (event) => {
		const ctx = event.detail?.ctx;
		if (!ctx || (ctx.response?.status ?? 0) < 400) return;
		showNavError(ctx);
	});
	document.addEventListener("htmx:error", (event) => {
		const error = event.detail?.error;
		if (error?.name === "AbortError") return;
		showNavError(event.detail?.ctx);
	});
	document.addEventListener("htmx:before:swap", (event) => {
		const ctx = event.detail?.ctx;
		if ((ctx?.response?.status ?? 0) >= 400) {
			event.preventDefault();
			focusAfterSettle = false;
			return;
		}
		const target = ctx?.target;
		if (target === document.body || target?.id === "content") {
			focusAfterSettle = true;
		}
	});
	document.addEventListener("htmx:before:settle", refresh);
	document.addEventListener("htmx:after:swap", () => {
		clearNavError();
		const title = document.querySelector("[data-rolling-title]");
		if (title && !title.dataset.rollingInitialized) refresh();
	});
	document.addEventListener("htmx:after:settle", () => {
		clearNavError();
		focusPageHeading();
	});
	document.addEventListener(
		"pointerdown",
		(event) => {
			const filter = document.querySelector(".tag-filter[open]");
			if (!filter || filter.contains(event.target)) return;
			filter.open = false;
		},
		true,
	);
})();
