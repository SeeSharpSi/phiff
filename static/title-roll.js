(() => {
	const MAX_DURATION = 750;
	const SONG_MAX_DURATION = 500;
	const FADE_DURATION = 180;
	const FADE_STAGGER = 60;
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
				rollEasing: "linear",
			}),
		}));
		for (const item of controllers) remember(item.host, item.controller);

		Promise.all(items.map((item) => whenReady(item.element))).then(() => {
			for (const item of controllers) {
				item.controller.update({ text: item.target });
			}
		});
	};

	const initSongNames = () => {
		if (!window.RollingNumber) return;
		const entries = [...document.querySelectorAll(".song-list li")];
		entries.forEach((entry, entryIndex) => {
			const name = entry.querySelector("[data-rolling-name]");
			if (!name || name.dataset.rollingInitialized) return;
			name.dataset.rollingInitialized = "true";

			entry.animate(
				[{ opacity: 0 }, { opacity: 1 }],
				{
					duration: FADE_DURATION,
					delay: entryIndex * FADE_STAGGER,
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
					rollEasing: "linear",
				}),
			}));
			for (const item of controllers) remember(item.host, item.controller);

			Promise.all(items.map((item) => whenReady(item.element))).then(() => {
				setTimeout(() => {
					for (const item of controllers) {
						item.controller.update({ text: item.target });
					}
				}, entryIndex * FADE_STAGGER);
			});
		});
	};

	const init = () => {
		destroyDisconnected();
		if (REDUCED_MOTION) return;
		initTitle();
		initSongNames();
	};

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", init, { once: true });
	} else {
		init();
	}
	document.addEventListener("htmx:after:settle", () => {
		requestAnimationFrame(init);
	});
})();
