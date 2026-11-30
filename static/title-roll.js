(() => {
	const MAX_DURATION = 750;
	const ALPHABETS = {
		lower: " abcdefghijklmnopqrstuvwxyz",
		upper: " ABCDEFGHIJKLMNOPQRSTUVWXYZ",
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

	const init = () => {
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
			target: item.target,
			controller: window.RollingNumber.createRollingText(item.element, {
				text: " ",
				charset: item.charset,
				duration: Math.round((MAX_DURATION * item.index) / maxIndex),
			}),
		}));

		Promise.all(items.map((item) => whenReady(item.element))).then(() => {
			for (const item of controllers) {
				item.controller.update({ text: item.target });
			}
		});
	};

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", init, { once: true });
	} else {
		init();
	}
})();
