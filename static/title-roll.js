(() => {
	if (window.__worshipTitleRollLoaded) return;
	window.__worshipTitleRollLoaded = true;

	const MAX_DURATION = 2250;
	const FADE_DURATION = 900;
	const FADE_START_DELAY = 0;
	const FADE_STAGGER = 100;
	const FADE_STAGGER_MAX = 900;
	const FADE_LOAD_LIMIT = 4000;
	const ENTRANCE_READY_TIMEOUT = 1000;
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
	const entranceTimers = new Set();
	const entranceObservers = new Set();
	let entranceGeneration = 0;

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

	const clearPendingEntrance = () => {
		entranceGeneration++;
		for (const id of entranceTimers) clearTimeout(id);
		entranceTimers.clear();
		for (const observer of entranceObservers) observer.disconnect();
		entranceObservers.clear();
	};

	const queueEntrance = (callback, delay, generation = entranceGeneration) => {
		const id = setTimeout(() => {
			entranceTimers.delete(id);
			if (generation !== entranceGeneration) return;
			callback();
		}, delay);
		entranceTimers.add(id);
		return id;
	};

	const destroyDisconnected = () => {
		let removed = false;
		for (let index = activeControllers.length - 1; index >= 0; index--) {
			const item = activeControllers[index];
			if (item.host.isConnected) continue;
			item.controller.destroy();
			activeControllers.splice(index, 1);
			removed = true;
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
		if (removed) clearPendingEntrance();
	};

	const stopTitleRolls = () => {
		clearPendingEntrance();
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

	const whenReady = (element) =>
		new Promise((resolve) => {
			if (element.hasAttribute("data-rn-ready")) {
				resolve(true);
				return;
			}
			let settled = false;
			let timer = 0;
			let observer = null;
			const finish = (ready) => {
				if (settled) return;
				settled = true;
				if (timer) {
					clearTimeout(timer);
					entranceTimers.delete(timer);
					timer = 0;
				}
				observer?.disconnect();
				if (observer) entranceObservers.delete(observer);
				resolve(ready);
			};
			observer = new MutationObserver(() => {
				if (!element.hasAttribute("data-rn-ready")) return;
				finish(true);
			});
			entranceObservers.add(observer);
			observer.observe(element, {
				attributes: true,
				attributeFilter: ["data-rn-ready"],
			});
			timer = queueEntrance(() => finish(false), ENTRANCE_READY_TIMEOUT);
		});

	const startControllers = (controllers) => {
		const generation = entranceGeneration;
		Promise.all(controllers.map((item) => whenReady(item.host))).then((ready) => {
			if (generation !== entranceGeneration) return;
			if (ready.some((value) => !value)) {
				stopTitleRolls();
				failIntro();
				return;
			}
			requestAnimationFrame(() => {
				if (generation !== entranceGeneration) return;
				controllers.forEach((item, index) => {
					queueEntrance(
						() => {
							if (!item.host.isConnected) return;
							item.controller.update({ text: item.target });
						},
						index * LETTER_STAGGER,
						generation,
					);
				});
			});
		});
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

		if (!window.RollingNumber) {
			failIntro();
			return;
		}
		const letters = [...title.querySelectorAll("[data-letter]")];
		if (!letters.length) return;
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
				const controller = window.RollingNumber.createRollingText(item.element, {
					text: " ",
					charset: item.charset,
					duration: Math.round((MAX_DURATION * item.index) / maxIndex),
				});
				controllers.push({
					host: item.element,
					target: item.target,
					controller,
				});
			}
		} catch (error) {
			for (const item of controllers) item.controller.destroy();
			for (const slot of slots) slot.classList.remove("is-rolling");
			failIntro();
			return;
		}
		for (const item of controllers) remember(item.host, item.controller);

		startControllers(controllers);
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

	const syncChordVisibility = () => {
		const toggle = document.querySelector("#show-chords");
		if (!toggle) return;
		for (const lyrics of document.querySelectorAll("#song-lyrics .lyrics")) {
			lyrics.classList.toggle("chords-hidden", !toggle.checked);
		}
	};

	const updateSongURL = () => {		const selector = document.querySelector("#song-key");
		const toggle = document.querySelector("#show-chords");
		const url = new URL(window.location.href);
		if (selector) url.searchParams.set("key", selector.value);
		if (toggle?.checked) url.searchParams.set("chords", "on");
		else url.searchParams.delete("chords");
		window.history.replaceState(window.history.state, "", url);
	};

	const selectKey = (key) => {
		for (const lyrics of document.querySelectorAll("#song-lyrics [data-lyrics-key]")) {
			lyrics.classList.toggle("is-selected", lyrics.dataset.lyricsKey === key);
		}
	};

	const hideKeySubmit = (form) => {
		const submit = form?.querySelector("[data-native-submit]");
		if (submit) submit.hidden = true;
	};
	const initKeySelector = () => {
		const selector = document.querySelector("#song-key");
		if (!selector) return;
		selectKey(selector.value);
		const form = selector.closest("form.key-form");
		if (form && !form.dataset.bound) {
			form.dataset.bound = "true";
			form.addEventListener("submit", (event) => {
				event.preventDefault();
				selectKey(selector.value);
				syncChordVisibility();
				updateSongURL();
			});
		}
		if (form) hideKeySubmit(form);
		if (selector.dataset.bound) return;
		selector.dataset.bound = "true";
		selector.addEventListener("change", () => {
			selectKey(selector.value);
			updateSongURL();
		});
	};

	const applyFontStep = () => {
		const lyrics = document.querySelector("#song-lyrics");
		if (!lyrics) return;
		lyrics.dataset.fontStep = String(fontStep);
		lyrics.style.setProperty("--lyrics-size", `${1 + fontStep / 10}em`);
	};

	const persistFontStep = () => {
		try {
			window.localStorage.setItem(FONT_STORAGE_KEY, String(fontStep));
		} catch (error) {}
	};

	const adjustLyricsFont = (direction) => {
		fontStep = Math.min(
			FONT_STEP_MAX,
			Math.max(FONT_STEP_MIN, fontStep + direction),
		);
		applyFontStep();
		persistFontStep();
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
		destroyDisconnected();
		syncChordVisibility();
		initKeySelector();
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
	document.addEventListener("click", (event) => {
		const button = event.target.closest?.("[data-font-action]");
		if (!button) return;
		adjustLyricsFont(button.dataset.fontAction === "increase" ? 1 : -1);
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
