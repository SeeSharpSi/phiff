(() => {
	const MAX_DURATION = 2250;
	const SONG_MAX_DURATION = 500;
	const FADE_DURATION = 300;
	const FADE_START_DELAY = 100;
	const FADE_STAGGER = 150;
	const FADE_ROLL_DELAY = FADE_DURATION * 0.2;
	const LETTER_STAGGER = 200;
	const SONG_LETTER_STAGGER = 100;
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

	const startControllers = (controllers, baseDelay = 0, letterStagger = LETTER_STAGGER) => {
		Promise.all(controllers.map((item) => whenReady(item.host))).then(() => {
			controllers.forEach((item, index) => {
				setTimeout(() => {
					item.controller.update({ text: item.target });
				}, baseDelay + index * letterStagger);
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

	const initSongNames = () => {		if (!window.RollingNumber) return;
		const entries = [...document.querySelectorAll(".song-list li")];
		entries.forEach((entry, entryIndex) => {
			const name = entry.querySelector("[data-rolling-name]");
			if (!name || name.dataset.rollingInitialized) return;
			name.dataset.rollingInitialized = "true";

			entry.animate(
				[{ opacity: 0 }, { opacity: 1 }],
				{
					duration: FADE_DURATION,
					delay: FADE_START_DELAY + entryIndex * FADE_STAGGER,
					easing: "ease-out",
					fill: "backwards",
				},
			);

			const text = name.textContent;
			name.setAttribute("aria-label", text);
			name.textContent = "";
			const items = [];
			for (const character of text) {
				if (!/[A-Za-z]/.test(character)) {
					name.append(document.createTextNode(character));
					continue;
				}
				const charset =
					character === character.toLowerCase() ? ALPHABETS.lower : ALPHABETS.upper;
				const element = document.createElement("span");
				element.className = "roll-letter";
				name.append(element);
				items.push({
					element,
					target: character,
					charset,
					index: charset.indexOf(character),
				});
			}

			const controllers = items.map((item) => ({
				host: item.element,
				target: item.target,
				controller: window.RollingNumber.createRollingText(item.element, {
					text: " ",
					charset: item.charset,
					duration: Math.round((SONG_MAX_DURATION * item.index) / 26),
				}),
			}));
			for (const item of controllers) remember(item.host, item.controller);

			startControllers(controllers, FADE_START_DELAY + entryIndex * FADE_STAGGER + FADE_ROLL_DELAY, SONG_LETTER_STAGGER);
		});
	};

	const syncChordVisibility = () => {
		const toggle = document.querySelector("#show-chords");
		if (!toggle) return;
		for (const lyrics of document.querySelectorAll("#song-lyrics .lyrics")) {
			lyrics.classList.toggle("chords-hidden", !toggle.checked);
		}
	};

	const updateSongURL = () => {
		const selector = document.querySelector("#song-key");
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

	const init = () => {
		destroyDisconnected();
		syncChordVisibility();
		initKeySelector();
		if (REDUCED_MOTION) return;
		initTitle();
		initSongNames();
	};

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", init, { once: true });
	} else {
		init();
	}
	document.addEventListener("change", (event) => {
		if (event.target instanceof HTMLInputElement && event.target.id === "show-chords") {
			syncChordVisibility();
			updateSongURL();
		}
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
