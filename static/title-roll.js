(() => {
	const MAX_DURATION = 2250;
	const FADE_DURATION = 450;
	const FADE_START_DELAY = 0;
	const FADE_STAGGER = 50;
	const LETTER_STAGGER = 200;
	const BOUNCE_SPREAD = 60;
	const BOUNCE_ACCELERATION = 420;
	const BOUNCE_IMPULSE = 120;
	const BOUNCE_RESTITUTION = 0.3;
	const BOUNCE_MAX_VELOCITY = 600;
	const BOUNCE_VIEWPORT_MARGIN = 8;
	const BOUNCE_REBOUND = 20;
	const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	const ALPHABETS = {
		lower: " abcdefghijklmnopqrstuvwxyz",
		upper: " ABCDEFGHIJKLMNOPQRSTUVWXYZ",
	};
	const activeControllers = [];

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

	const initTitleBounce = (title, letters) => {
		const trigger = document.createElement("button");
		trigger.type = "button";
		trigger.className = "title-roll-trigger";
		trigger.setAttribute("aria-label", title.getAttribute("aria-label") ?? "Songs");
		trigger.append(...letters);
		title.replaceChildren(trigger);

		const offsets = letters.map((_, index) =>
			letters.length === 1 ? 0 : (index / (letters.length - 1)) * 2 - 1,
		);
		let spread = 0;
		let velocity = 0;
		let limit = BOUNCE_SPREAD;
		let frame = 0;
		let lastTime = 0;

		const clear = () => {
			for (const letter of letters) {
				letter.style.removeProperty("translate");
				letter.style.removeProperty("will-change");
			}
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
			if (!title.isConnected || !trigger.isConnected) {
				lastTime = 0;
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
			letters.forEach((letter, index) => {
				letter.style.translate = `${(spread * offsets[index]).toFixed(2)}px`;
				letter.style.willChange = "translate";
			});
			frame = requestAnimationFrame(step);
		};

		const tap = () => {
			if (!trigger.isConnected) return;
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
	};

	const initTitle = () => {
		const title = document.querySelector("[data-rolling-title]");
		if (!title || title.dataset.rollingInitialized || !window.RollingNumber) return;
		const letters = [...title.querySelectorAll("[data-letter]")];
		if (!letters.length) return;
		title.dataset.rollingInitialized = "true";
		initTitleBounce(title, letters);

		const items = letters.map((element) => {
			const target = element.dataset.letter;
			const charset =
				target === target.toLowerCase() ? ALPHABETS.lower : ALPHABETS.upper;
			return { element, target, charset, index: charset.indexOf(target) };
		});
		const maxIndex = Math.max(...items.map((item) => item.index), 1);

		const controllers = items.map((item) => ({
			host: item.element,
			target: item.target,
			controller: window.RollingNumber.createRollingText(item.element, {
				text: " ",
				charset: item.charset,
				duration: Math.round((MAX_DURATION * item.index) / maxIndex),
			}),
		}));
		for (const item of controllers) remember(item.host, item.controller);

		startControllers(controllers);
	};

	const initSongFades = () => {
		const animations = [];
		const entries = [...document.querySelectorAll(".song-list li")];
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
			animation.pause();
			animations.push(animation);
		});
		const play = () => {
			for (const animation of animations) animation.play();
		};
		if (document.readyState === "complete") play();
		else window.addEventListener("load", play, { once: true });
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

	const init = () => {
		destroyDisconnected();
		syncChordVisibility();
		initKeySelector();
		if (REDUCED_MOTION) return;
		initTitle();
	};

	const boot = () => {
		init();
		if (!REDUCED_MOTION) initSongFades();
	};

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", boot, { once: true });
	} else {
		boot();
	}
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
	document.addEventListener("htmx:after:settle", () => {
		requestAnimationFrame(init);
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
