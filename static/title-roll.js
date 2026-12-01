(() => {
	const MAX_DURATION = 2250;
	const FADE_DURATION = 450;
	const FADE_START_DELAY = 0;
	const FADE_STAGGER = 50;
	const FADE_LOAD_LIMIT = 4000;
	const LETTER_STAGGER = 200;
	const BOUNCE_SPREAD = 60;
	const BOUNCE_ACCELERATION = 420;
	const BOUNCE_IMPULSE = 120;
	const BOUNCE_RESTITUTION = 0.3;
	const BOUNCE_MAX_VELOCITY = 600;
	const BOUNCE_VIEWPORT_MARGIN = 8;
	const BOUNCE_REBOUND = 20;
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

	const whenReady = (element) =>
		new Promise((resolve) => {
			if (element.hasAttribute("data-rn-ready")) {
				resolve();
				return;
			}
			const observer = new MutationObserver(() => {
				if (!element.hasAttribute("data-rn-ready")) return;
				observer.disconnect();
				resolve();
			});
			observer.observe(element, {
				attributes: true,
				attributeFilter: ["data-rn-ready"],
			});
			setTimeout(() => {
				observer.disconnect();
				resolve();
			}, 100);
		});

	const startControllers = (controllers) => {
		Promise.all(controllers.map((item) => whenReady(item.host))).then(() => {
			controllers.forEach((item, index) => {
				setTimeout(() => {
					item.controller.update({ text: item.target });
				}, index * LETTER_STAGGER);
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
		trigger.setAttribute("aria-label", title.getAttribute("aria-label") ?? "Songs");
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

	const initTitle = (animateEntrance) => {
		const title = document.querySelector("[data-rolling-title]");
		if (!title || title.dataset.rollingInitialized) return;
		title.dataset.rollingInitialized = "true";
		if (motionEnabled) initTitleBounce(title);
		if (!animateEntrance || !motionEnabled) return;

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
						delay: FADE_START_DELAY + entryIndex * FADE_STAGGER,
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
		let loadTimer = 0;
		const play = () => {
			if (loadTimer) clearTimeout(loadTimer);
			loadTimer = 0;
			if (!motionEnabled) return;
			for (const animation of songFadeAnimations) animation.play();
		};
		if (document.readyState === "complete") play();
		else {
			window.addEventListener("load", play, { once: true });
			loadTimer = setTimeout(() => {
				loadTimer = 0;
				cancelSongFades();
			}, FADE_LOAD_LIMIT);
		}
	};

	const cancelSongFades = () => {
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
		window.history.replaceState(null, "", url);
	};

	const selectKey = (key) => {
		for (const lyrics of document.querySelectorAll("#song-lyrics [data-lyrics-key]")) {
			lyrics.classList.toggle("is-selected", lyrics.dataset.lyricsKey === key);
		}
	};

	const initKeySelector = () => {
		const selector = document.querySelector("#song-key");
		if (!selector) return;
		selectKey(selector.value);
		if (selector.dataset.bound) return;
		selector.dataset.bound = "true";
		selector.addEventListener("change", () => {
			selectKey(selector.value);
			updateSongURL();
		});
	};

	const adjustLyricsFont = (direction) => {
		const lyrics = document.querySelector("#song-lyrics");
		if (!lyrics) return;
		const current = Number(lyrics.dataset.fontScale ?? "1");
		const next = Math.min(1.6, Math.max(0.8, current + direction * 0.1));
		lyrics.dataset.fontScale = String(next);
		lyrics.style.setProperty("--lyrics-size", `${next}em`);
	};

	const init = (animateTitle) => {
		destroyDisconnected();
		syncChordVisibility();
		initKeySelector();
		initTitle(animateTitle);
	};

	const boot = () => {
		const gatePending = document.documentElement.classList.contains("motion-pending");
		const allowEntrance = motionEnabled && gatePending;
		try {
			init(allowEntrance);
			settleIntro();
			if (allowEntrance) initSongFades();
		} catch (error) {
			stopTitleRolls();
			cancelSongFades();
			failIntro();
		} finally {
			settleIntro();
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
	const refresh = () => {
		try {
			init(motionEnabled);
		} catch (error) {
			stopTitleRolls();
			failIntro();
		}
	};
	document.addEventListener("htmx:after:swap", refresh);
	document.addEventListener("htmx:after:settle", refresh);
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
