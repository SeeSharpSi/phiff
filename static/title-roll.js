(() => {
	const MAX_DURATION = 2250;
	const FADE_DURATION = 450;
	const FADE_START_DELAY = 0;
	const FADE_STAGGER = 50;
	const LETTER_STAGGER = 200;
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

	const initTitle = () => {
		const title = document.querySelector("[data-rolling-title]");
		if (!title || title.dataset.rollingInitialized || !window.RollingNumber) return;
		const letters = [...title.querySelectorAll("[data-letter]")];
		if (!letters.length) return;
		title.dataset.rollingInitialized = "true";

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
