// Frontend integration tests for worship-site.
//
// Run from the repository root:
//   node --test tests/frontend.test.mjs
//
// Optional dependencies, no package.json or lockfile required:
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
//   CHROMIUM_PATH=/usr/bin/chromium \
//   node --test tests/frontend.test.mjs
//
// If Playwright cannot be imported, every browser test is skipped. Unless
// BASE_URL is set, the suite copies the repository to a temporary directory,
// replaces its songs directory with tests/fixtures/songs, starts `go run .`
// there on an ephemeral loopback port, and removes the directory when the run
// finishes.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixtureSongsDir = path.join(repoRoot, "tests", "fixtures", "songs");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let chromium = null;
for (const specifier of ["playwright", process.env.PLAYWRIGHT_MODULE].filter(Boolean)) {
	try {
		({ chromium } = await import(specifier));
		if (chromium) break;
	} catch (error) {}
}
const browserTest = (name, fn) =>
	test(name, { skip: chromium ? false : "playwright is not installed" }, fn);

let baseURL = process.env.BASE_URL || "";
let server = null;
let browser = null;
let tempRepo = "";

const freePort = () =>
	new Promise((resolve, reject) => {
		const probe = net.createServer();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const port = probe.address().port;
			probe.close(() => resolve(port));
		});
	});

const createFixtureRepo = () => {
	const dir = mkdtempSync(path.join(os.tmpdir(), "worship-site-frontend-"));
	try {
		cpSync(repoRoot, dir, {
			recursive: true,
			filter: (source) => source !== path.join(repoRoot, ".git"),
		});
		rmSync(path.join(dir, "songs"), { recursive: true, force: true });
		cpSync(fixtureSongsDir, path.join(dir, "songs"), { recursive: true });
	} catch (error) {
		rmSync(dir, { recursive: true, force: true });
		throw error;
	}
	return dir;
};

const removeFixtureRepo = () => {
	if (!tempRepo) return;
	rmSync(tempRepo, { recursive: true, force: true });
	tempRepo = "";
};

const stopServer = () => {
	if (!server) return;
	try {
		process.kill(-server.pid, "SIGTERM");
	} catch (error) {
		try {
			server.kill("SIGTERM");
		} catch (error) {}
	}
	server = null;
};

before(async () => {
	if (!chromium) return;
	try {
		if (!baseURL) {
			const port = await freePort();
			baseURL = `http://127.0.0.1:${port}`;
			tempRepo = createFixtureRepo();
			server = spawn("go", ["run", ".", "-addr", `127.0.0.1:${port}`], {
				cwd: tempRepo,
				detached: process.platform !== "win32",
				stdio: "ignore",
			});
			let started = false;
			for (let attempt = 0; attempt < 120; attempt++) {
				try {
					const response = await fetch(`${baseURL}/healthz`);
					if (response.ok) {
						started = true;
						break;
					}
				} catch (error) {}
				await sleep(250);
			}
			if (!started) {
				throw new Error(`worship-site did not start on ${baseURL}`);
			}
		}
		const launch = { headless: true };
		const executablePath =
			process.env.CHROMIUM_PATH ||
			(existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : "");
		if (executablePath) launch.executablePath = executablePath;
		browser = await chromium.launch(launch);
	} catch (error) {
		await browser?.close();
		browser = null;
		stopServer();
		removeFixtureRepo();
		throw error;
	}
});

after(async () => {
	try {
		await browser?.close();
		stopServer();
	} finally {
		removeFixtureRepo();
	}
});

async function newPage(options = {}) {
	const context = await browser.newContext({
		viewport: { width: 1280, height: 900 },
		...options,
	});
	return { context, page: await context.newPage() };
}

async function openHome(page) {
	await page.goto(`${baseURL}/`, { waitUntil: "load" });
	await page.waitForSelector(".song-list");
	await page.waitForSelector(".title-roll-trigger");
}

async function openSong(page, slug = "amazing-grace") {
	await page.goto(`${baseURL}/${slug}`, { waitUntil: "load" });
	await page.waitForSelector(".song-page");
}

const fontStep = (page) =>
	page.locator("#song-lyrics").getAttribute("data-font-step");

const settleFrames = (page) =>
	page.evaluate(
		() =>
			new Promise((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(resolve)),
			),
	);

const readFontSlider = (page) =>
	page.evaluate(() => {
		const slider = document.querySelector("[data-font-slider]");
		const controls = document.querySelector("[data-font-controls]");
		const footer = document.querySelector(".song-footer");
		const footerLeft = document.querySelector(".song-footer-left");
		const home = document.querySelector(".home-link");
		const keySelector = document.querySelector(".key-selector");
		const showChords = document.querySelector("#show-chords");
		const key = document.querySelector("#song-key");
		const capo = document.querySelector("#song-capo");
		const capoOn = document.querySelector("#capo-on");
		const lyrics = document.querySelector("#song-lyrics");
		const box = (element) => {
			const rect = element.getBoundingClientRect();
			return {
				left: rect.left,
				top: rect.top,
				right: rect.right,
				bottom: rect.bottom,
				width: rect.width,
				height: rect.height,
				documentTop: rect.top + window.scrollY,
				documentBottom: rect.bottom + window.scrollY,
			};
		};
		const bodyStyle = getComputedStyle(document.body);
		return {
			value: slider.value,
			step: lyrics.dataset.fontStep,
			bodyFont: Number.parseFloat(bodyStyle.fontSize),
			lyricsFont: Number.parseFloat(getComputedStyle(lyrics).fontSize),
			lyricsHeight: lyrics.getBoundingClientRect().height,
			scrollY: window.scrollY,
			scrollWidth: document.documentElement.scrollWidth,
			clientWidth: document.documentElement.clientWidth,
			sliderTouchAction: getComputedStyle(slider).touchAction,
			bodyTouchAction: bodyStyle.touchAction,
			footerTouchAction: getComputedStyle(footer).touchAction,
			lyricsTouchAction: getComputedStyle(lyrics).touchAction,
			slider: box(slider),
			controls: box(controls),
			footer: box(footer),
			footerLeft: box(footerLeft),
			home: box(home),
			keySelector: keySelector ? box(keySelector) : null,
			showChords: showChords ? box(showChords) : null,
			key: key ? box(key) : null,
			capo: capo ? box(capo) : null,
			capoOn: capoOn ? box(capoOn) : null,
			controlsDisplay: getComputedStyle(controls).display,
			storedStep: window.localStorage.getItem("worship.lyricsFontStep"),
		};
	});

// Home, the font slider, Show chords and the key select share the first footer
// row. The capo toggle and capo select sit completely below that row, with the
// toggles sharing one left edge and the selects sharing another.
const assertKeyCapoGrid = (layout, label) => {
	assert.ok(layout.home, `${label}: the Home link is present`);
	assert.ok(layout.showChords, `${label}: the Show chords toggle is present`);
	assert.ok(layout.key, `${label}: the key select is present`);
	assert.ok(layout.capoOn, `${label}: the capo toggle is present`);
	assert.ok(layout.capo, `${label}: the capo select is present`);
	const topRow = [
		["Home", layout.home],
		["Show chords", layout.showChords],
		["key select", layout.key],
	];
	if (layout.controlsDisplay !== "none") {
		topRow.push(["font slider", layout.slider]);
	}
	for (const [name, control] of topRow) {
		assert.ok(
			Math.abs(control.top - layout.home.top) < 0.5,
			`${label}: ${name} shares the first footer row top (${control.top} vs ${layout.home.top})`,
		);
	}
	const firstRowBottom = Math.max(...topRow.map(([, control]) => control.bottom));
	for (const [row, toggle, select] of [
		["chords", layout.showChords, layout.key],
		["capo", layout.capoOn, layout.capo],
	]) {
		assert.ok(
			Math.abs(toggle.top - select.top) < 1,
			`${label}: ${row} toggle and select share a row top (${toggle.top} vs ${select.top})`,
		);
		assert.ok(
			toggle.right < select.left,
			`${label}: ${row} toggle sits left of its select (${toggle.right} vs ${select.left})`,
		);
		assert.ok(
			Math.abs(toggle.width - toggle.height) < 0.5,
			`${label}: ${row} toggle is square (${toggle.width}px by ${toggle.height}px)`,
		);
		assert.ok(
			Math.abs(toggle.height - 34) < 0.5,
			`${label}: ${row} toggle is 34px tall (${toggle.height}px)`,
		);
	}
	assert.ok(
		Math.abs(layout.showChords.left - layout.capoOn.left) < 0.5,
		`${label}: toggles share the left column edge (${layout.showChords.left} vs ${layout.capoOn.left})`,
	);
	assert.ok(
		Math.abs(layout.key.left - layout.capo.left) < 0.5,
		`${label}: selects share the right column edge (${layout.key.left} vs ${layout.capo.left})`,
	);
	for (const [name, control] of [
		["capo toggle", layout.capoOn],
		["capo select", layout.capo],
	]) {
		assert.ok(
			control.top >= firstRowBottom - 0.5,
			`${label}: ${name} sits below the first footer row (${control.top} vs ${firstRowBottom})`,
		);
	}
	assert.ok(
		Math.abs(layout.key.width - layout.capo.width) < 0.5,
		`${label}: selects are equal width (${layout.key.width}px vs ${layout.capo.width}px)`,
	);
};

browserTest("history traversal restores once and one font key step is one step", async () => {
	const { context, page } = await newPage();
	try {
		await openHome(page);
		await page.evaluate(() => localStorage.clear());
		let restores = 0;
		let titleRollRequests = 0;
		page.on("request", (request) => {
			if (request.headers()["hx-history-restore-request"] === "true") restores++;
			if (/\/static\/title-roll\.js/.test(request.url())) titleRollRequests++;
		});
		for (let traversal = 0; traversal < 3; traversal++) {
			await page.locator(".song-link").first().click();
			await page.waitForSelector(".song-page");
			restores = 0;
			titleRollRequests = 0;
			await page.goBack();
			await page.waitForSelector(".song-list");
			assert.equal(restores, 1, "one history restore per Back");
			assert.equal(titleRollRequests, 0, "head script is not re-executed");
			restores = 0;
			titleRollRequests = 0;
			await page.goForward();
			await page.waitForSelector(".song-page");
			assert.equal(restores, 1, "one history restore per Forward");
			assert.equal(titleRollRequests, 0, "head script is not re-executed");
			restores = 0;
			titleRollRequests = 0;
			await page.goBack();
			await page.waitForSelector(".song-list");
			assert.equal(restores, 1, "one history restore after Forward");
		}
		await page.locator(".song-link").first().click();
		await page.waitForSelector(".song-page");
		await page.evaluate(() => {
			const lyrics = document.querySelector("#song-lyrics");
			delete lyrics.dataset.fontStep;
			lyrics.style.removeProperty("--lyrics-size");
		});
		const before = Number(await fontStep(page));
		const slider = page.getByRole("slider", { name: "Lyric font size" });
		await slider.focus();
		await slider.press("ArrowRight");
		assert.equal(Number(await fontStep(page)), before + 1);
	} finally {
		await context.close();
	}
});

browserTest("font size uses integer steps and survives song changes and reloads", async () => {
	const { context, page } = await newPage();
	try {
		await openSong(page);
		await page.evaluate(() => localStorage.clear());
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector(".song-page");
		const slider = page.getByRole("slider", { name: "Lyric font size" });
		assert.equal(await fontStep(page), "0");
		assert.equal(await slider.inputValue(), "0");
		await slider.focus();
		await slider.press("ArrowRight");
		await slider.press("ArrowRight");
		assert.equal(await fontStep(page), "2");
		assert.equal(await slider.inputValue(), "2");
		assert.equal(
			await page.evaluate(() => localStorage.getItem("worship.lyricsFontStep")),
			"2",
		);
		assert.equal(await page.locator("#song-lyrics").evaluate((element) => getComputedStyle(element).fontSize), "24px");
		await page.locator(".home-link").click();
		await page.waitForSelector(".song-list");
		await page.locator(".song-link").first().click();
		await page.waitForSelector(".song-page");
		assert.equal(await fontStep(page), "2");
		assert.equal(await page.getByRole("slider", { name: "Lyric font size" }).inputValue(), "2");
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector(".song-page");
		assert.equal(await fontStep(page), "2");
		assert.equal(await page.getByRole("slider", { name: "Lyric font size" }).inputValue(), "2");
		await page.evaluate(() => localStorage.clear());
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector(".song-page");
		assert.equal(await fontStep(page), "0");
		assert.equal(await page.getByRole("slider", { name: "Lyric font size" }).inputValue(), "0");
	} finally {
		await context.close();
	}
});

browserTest("lyric slider is one native accessible control with live keyboard steps and chord scaling", async () => {
	const { context, page } = await newPage();
	try {
		await page.goto(`${baseURL}/chord-test-three?chords=on`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		await page.evaluate(() => localStorage.clear());
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector("[data-font-controls]:not([hidden])");

		const sliders = page.getByRole("slider", { name: "Lyric font size" });
		assert.equal(await sliders.count(), 1, "one labeled slider is exposed");
		assert.equal(
			await page.locator("[data-font-controls] input[type=range]").count(),
			1,
			"one native range is rendered",
		);
		assert.equal(
			await page.locator("[data-font-controls] button, [data-font-action], .font-button").count(),
			0,
			"no separate visual font controls remain",
		);
		const slider = sliders;
		assert.equal(await slider.getAttribute("min"), "-2");
		assert.equal(await slider.getAttribute("max"), "6");
		assert.equal(await slider.getAttribute("step"), "1");
		assert.equal(await slider.getAttribute("value"), "0");
		assert.equal(await slider.getAttribute("aria-controls"), "song-lyrics");
		assert.equal(
			await slider.evaluate((element) => element.labels?.[0]?.textContent.trim()),
			"Lyric font size",
		);

		const initial = await readFontSlider(page);
		assert.equal(initial.value, "0");
		assert.equal(initial.step, "0");
		assert.equal(initial.bodyFont, 20, "desktop default body size is unchanged");
		assert.ok(
			Math.abs(initial.lyricsFont - initial.bodyFont) < 0.01,
			"initial lyric size matches the default body size",
		);

		const box = await slider.boundingBox();
		assert.equal(box.height, 34, "slider is 34px tall");
		assert.ok(initial.slider.width > 300, `desktop slider fills the footer (${initial.slider.width}px)`);
		assert.ok(
			Math.abs(initial.slider.left - (initial.home.right + 10)) < 0.5,
			`the Home gap is 10px (${initial.slider.left - initial.home.right}px)`,
		);
		assert.ok(
			Math.abs(initial.keySelector.left - (initial.slider.right + 10)) < 0.5,
			`the chord/key gap matches the Home gap (${initial.keySelector.left - initial.slider.right}px)`,
		);
		assert.ok(
			Math.abs(initial.footerLeft.right - initial.slider.right) < 0.5,
			"the slider reaches the right edge of the footer-left row",
		);
		assert.ok(
			Math.abs(initial.slider.width - initial.controls.width) < 0.5,
			"the slider fills its font control slot",
		);
		const style = await slider.evaluate((element) => {
			const computed = getComputedStyle(element);
			return {
				borderWidth: computed.borderTopWidth,
				borderStyle: computed.borderTopStyle,
				borderColor: computed.borderTopColor,
				borderRadius: computed.borderTopLeftRadius,
				backgroundColor: computed.backgroundColor,
				backgroundImage: computed.backgroundImage,
				backgroundSize: computed.backgroundSize,
				color: computed.color,
				appearance: computed.appearance,
				touchAction: computed.touchAction,
			};
		});
		assert.equal(style.borderWidth, "1px");
		assert.equal(style.borderStyle, "solid");
		assert.equal(style.borderColor, "rgb(0, 0, 0)", "outline is black");
		assert.equal(style.borderRadius, "0px", "corners are square");
		assert.equal(style.backgroundColor, "rgb(255, 255, 255)");
		assert.match(style.backgroundImage, /linear-gradient/);
		assert.match(style.backgroundSize, /6px/);
		assert.equal(style.color, "rgb(0, 121, 76)", "thumb color is the accent green");
		assert.equal(style.appearance, "none");
		assert.equal(style.touchAction, "none", "touch-action is limited to the slider");

		await slider.focus();
		const outline = await slider.evaluate((element) => {
			const computed = getComputedStyle(element);
			return {
				visible: element.matches(":focus-visible"),
				width: computed.outlineWidth,
				style: computed.outlineStyle,
			};
		});
		assert.equal(outline.visible, true);
		assert.equal(outline.width, "3px");
		assert.equal(outline.style, "solid");

		await slider.press("Home");
		const lowest = await readFontSlider(page);
		assert.equal(lowest.value, "-2");
		assert.equal(lowest.step, "-2");
		assert.equal(lowest.storedStep, "-2");
		assert.ok(Math.abs(lowest.lyricsFont - lowest.bodyFont * 0.8) < 0.01);
		let chordScale = await page.evaluate(() => {
			const lyric = Number.parseFloat(
				getComputedStyle(document.querySelector("#song-lyrics")).fontSize,
			);
			const chord = document.querySelector(".lyrics.is-selected .lyric-chord");
			return {
				lyric,
				chord: chord ? Number.parseFloat(getComputedStyle(chord).fontSize) : null,
			};
		});
		assert.ok(chordScale.chord !== null, "a visible chord is measured");
		assert.ok(
			Math.abs(chordScale.chord - chordScale.lyric * 0.62) < 0.02,
			"chords scale with the lyric font",
		);

		await slider.press("ArrowRight");
		const middle = await readFontSlider(page);
		assert.equal(middle.value, "-1", "one arrow key is one integer step");
		assert.equal(middle.step, "-1");
		assert.equal(middle.storedStep, "-1");

		await slider.press("End");
		const highest = await readFontSlider(page);
		assert.equal(highest.value, "6");
		assert.equal(highest.step, "6");
		assert.equal(highest.storedStep, "6");
		assert.ok(Math.abs(highest.lyricsFont - highest.bodyFont * 1.6) < 0.01);
		chordScale = await page.evaluate(() => {
			const lyric = Number.parseFloat(
				getComputedStyle(document.querySelector("#song-lyrics")).fontSize,
			);
			const chord = document.querySelector(".lyrics.is-selected .lyric-chord");
			return {
				lyric,
				chord: chord ? Number.parseFloat(getComputedStyle(chord).fontSize) : null,
			};
		});
		assert.ok(
			Math.abs(chordScale.chord - chordScale.lyric * 0.62) < 0.02,
			"chords scale at the top step",
		);

		await slider.press("ArrowRight");
		assert.equal(await slider.inputValue(), "6", "the maximum is clamped");
		await slider.press("ArrowLeft");
		const afterLeft = await readFontSlider(page);
		assert.equal(afterLeft.value, "5");
		assert.equal(afterLeft.step, "5");

		await page.locator("[data-page-heading]").click();
		await settleFrames(page);
		const blurred = await readFontSlider(page);
		assert.equal(blurred.value, "5", "blur does not reset the selected value");
		assert.equal(blurred.step, "5");

		await page.reload({ waitUntil: "load" });
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		const restored = await readFontSlider(page);
		assert.equal(restored.value, "5");
		assert.equal(restored.step, "5");
		assert.equal(restored.storedStep, "5");
	} finally {
		await context.close();
	}
});

browserTest("mouse drag keeps the footer in place while font size reflows lyrics", async () => {
	const { context, page } = await newPage({ viewport: { width: 390, height: 700 } });
	try {
		await page.goto(`${baseURL}/chord-test-three?chords=on`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		await page.evaluate(() => localStorage.clear());
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		await page.evaluate(() =>
			window.scrollTo(0, document.documentElement.scrollHeight),
		);
		await settleFrames(page);

		const assertFooterFixed = async (actual, expected, label) => {
			for (const edge of ["left", "top", "width", "height"]) {
				assert.ok(
					Math.abs(actual.slider[edge] - expected.slider[edge]) < 1,
					`${label}: slider ${edge} stays at the starting viewport rect`,
				);
			}
			assert.ok(
				Math.abs(actual.footer.top - expected.footer.top) < 1,
				`${label}: footer stays at the starting viewport position`,
			);
			assert.equal(
				await page
					.locator("[data-font-controls]")
					.evaluate((element) => getComputedStyle(element).position),
				"static",
				`${label}: the slider is not fixed`,
			);
			assert.equal(
				await page.locator("[data-font-slider-placeholder]").isHidden(),
				true,
				`${label}: the placeholder stays hidden`,
			);
		};

		const initial = await readFontSlider(page);
		assert.equal(initial.value, "0");
		assert.ok(Math.abs(initial.lyricsFont - initial.bodyFont) < 0.01);
		const box = await page.locator("[data-font-slider]").boundingBox();
		const min = Number(await page.locator("[data-font-slider]").getAttribute("min"));
		const max = Number(await page.locator("[data-font-slider]").getAttribute("max"));
		const ratio = (Number(initial.value) - min) / (max - min);
		const thumbX = box.x + 6 + (box.width - 12) * ratio;
		const thumbY = box.y + box.height / 2;
		await page.mouse.move(thumbX, thumbY);
		await page.mouse.down();
		await settleFrames(page);
		const pressed = await readFontSlider(page);
		await assertFooterFixed(pressed, initial, "pointer down");

		await page.mouse.move(thumbX + 80, thumbY, { steps: 6 });
		await settleFrames(page);
		const grown = await readFontSlider(page);
		assert.ok(Number(grown.value) > Number(initial.value), "drag grows the font");
		assert.equal(grown.step, grown.value);
		assert.ok(grown.lyricsHeight > initial.lyricsHeight + 20, "larger lyrics reflow the page");
		await assertFooterFixed(grown, initial, "during growth");
		assert.ok(
			Math.abs(
				grown.scrollY -
					initial.scrollY -
					(grown.lyricsHeight - initial.lyricsHeight),
			) < 3,
			"scroll compensates the lyrics growth",
		);

		await page.mouse.move(thumbX - 40, thumbY, { steps: 6 });
		await settleFrames(page);
		const shrunk = await readFontSlider(page);
		assert.ok(Number(shrunk.value) < Number(grown.value), "drag shrinks the font");
		assert.ok(shrunk.lyricsHeight < grown.lyricsHeight - 20, "smaller lyrics shrink the page");
		await assertFooterFixed(shrunk, initial, "during shrink");

		await page.mouse.up();
		await settleFrames(page);
		const released = await readFontSlider(page);
		assert.equal(released.value, shrunk.value, "release does not reset the value");
		assert.equal(released.step, shrunk.value);
		assert.equal(released.storedStep, shrunk.value);
		await assertFooterFixed(released, initial, "after release");
	} finally {
		await context.close();
	}
});

browserTest("touch drag keeps the footer in place while font size reflows lyrics", async () => {
	const { context, page } = await newPage({
		viewport: { width: 390, height: 700 },
		hasTouch: true,
	});
	try {
		await page.goto(`${baseURL}/chord-test-three?chords=on`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		await page.evaluate(() =>
			window.scrollTo(0, document.documentElement.scrollHeight),
		);
		await settleFrames(page);

		const initial = await readFontSlider(page);
		assert.equal(initial.sliderTouchAction, "none");
		assert.equal(initial.bodyTouchAction, "auto");
		assert.equal(initial.footerTouchAction, "auto");
		assert.equal(initial.lyricsTouchAction, "auto");
		const box = await page.locator("[data-font-slider]").boundingBox();
		const min = Number(await page.locator("[data-font-slider]").getAttribute("min"));
		const max = Number(await page.locator("[data-font-slider]").getAttribute("max"));
		const ratio = (Number(initial.value) - min) / (max - min);
		const thumbX = box.x + 6 + (box.width - 12) * ratio;
		const thumbY = box.y + box.height / 2;
		const cdp = await context.newCDPSession(page);
		const touch = (type, points) =>
			cdp.send("Input.dispatchTouchEvent", {
				type,
				touchPoints: points.map((point) => ({
					x: point.x,
					y: point.y,
					id: 1,
					radiusX: 1,
					radiusY: 1,
					force: 1,
				})),
			});

		// Real touch events through CDP, not mouse events with a touch flag.
		await touch("touchStart", [{ x: thumbX, y: thumbY }]);
		await settleFrames(page);
		for (let step = 1; step <= 5; step++) {
			await touch("touchMove", [{ x: thumbX + step * 10, y: thumbY }]);
			await page.waitForTimeout(20);
		}
		await settleFrames(page);
		const dragged = await readFontSlider(page);
		assert.ok(Number(dragged.value) > Number(initial.value), "touch drag grows the font");
		assert.ok(dragged.lyricsHeight > initial.lyricsHeight + 20, "larger lyrics reflow the page");
		for (const edge of ["left", "top", "width", "height"]) {
			assert.ok(
				Math.abs(dragged.slider[edge] - initial.slider[edge]) < 1,
				`touch drag: slider ${edge} stays fixed`,
			);
		}
		assert.ok(
			Math.abs(dragged.footer.top - initial.footer.top) < 1,
			"touch drag: footer stays fixed",
		);
		assert.equal(
			await page
				.locator("[data-font-controls]")
				.evaluate((element) => getComputedStyle(element).position),
			"static",
			"touch drag: the slider is not fixed",
		);
		assert.equal(
			await page.locator("[data-font-slider-placeholder]").isHidden(),
			true,
			"touch drag: the placeholder stays hidden",
		);
		assert.ok(
			Math.abs(
				dragged.scrollY -
					initial.scrollY -
					(dragged.lyricsHeight - initial.lyricsHeight),
			) < 3,
			"touch drag: scroll compensates the lyrics growth",
		);

		const heldValue = dragged.value;
		await touch("touchEnd", []);
		await settleFrames(page);
		const released = await readFontSlider(page);
		assert.equal(released.value, heldValue, "touch release does not reset the value");
		assert.equal(released.step, heldValue);
		assert.equal(released.storedStep, heldValue);
		for (const edge of ["left", "top", "width", "height"]) {
			assert.ok(
				Math.abs(released.slider[edge] - initial.slider[edge]) < 1,
				`touch release: slider ${edge} stays fixed`,
			);
		}
		assert.equal(
			await page.locator("[data-font-controls]").evaluate(
				(element) => getComputedStyle(element).position,
			),
			"static",
			"touch release leaves the slider in flow",
		);
		assert.equal(
			await page.evaluate(() => document.body.getAttribute("style")),
			null,
			"no scroll lock is left on the body",
		);
	} finally {
		await context.close();
	}
});

browserTest("short page pins the slider during font drag and snaps back", async () => {
	const { context, page } = await newPage({ viewport: { width: 1280, height: 900 } });
	try {
		await page.goto(`${baseURL}/plain-test`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		await page.evaluate(() => localStorage.clear());
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector("[data-font-controls]:not([hidden])");

		const shortPage = await page.evaluate(
			() => document.documentElement.scrollHeight <= window.innerHeight + 1,
		);
		assert.equal(shortPage, true, "the test page is shorter than the viewport");
		const initial = await readFontSlider(page);
		assert.equal(initial.value, "0");
		const box = await page.locator("[data-font-slider]").boundingBox();
		const min = Number(await page.locator("[data-font-slider]").getAttribute("min"));
		const max = Number(await page.locator("[data-font-slider]").getAttribute("max"));
		const ratio = (Number(initial.value) - min) / (max - min);
		const thumbX = box.x + 6 + (box.width - 12) * ratio;
		const thumbY = box.y + box.height / 2;
		await page.mouse.move(thumbX, thumbY);
		await page.mouse.down();
		await settleFrames(page);

		const pinned = await readFontSlider(page);
		assert.equal(
			await page
				.locator("[data-font-controls]")
				.evaluate((element) => getComputedStyle(element).position),
			"fixed",
			"short page: the slider is pinned",
		);
		assert.equal(
			await page.locator("[data-font-slider-placeholder]").isHidden(),
			false,
			"short page: the placeholder holds the slot",
		);
		for (const edge of ["left", "top", "width", "height"]) {
			assert.ok(
				Math.abs(pinned.slider[edge] - initial.slider[edge]) < 0.5,
				`short page: pinned slider keeps its ${edge}`,
			);
		}

		await page.mouse.move(thumbX + 200, thumbY, { steps: 8 });
		await settleFrames(page);
		const dragged = await readFontSlider(page);
		assert.ok(Number(dragged.value) > Number(initial.value), "short page: drag grows the font");
		assert.ok(dragged.lyricsHeight > initial.lyricsHeight + 1, "short page: lyrics reflow");
		assert.equal(dragged.scrollY, 0, "short page: drag does not scroll");
		for (const edge of ["left", "top", "width", "height"]) {
			assert.ok(
				Math.abs(dragged.slider[edge] - initial.slider[edge]) < 0.5,
				`short page: dragged slider keeps its ${edge}`,
			);
		}
		assert.equal(
			await page
				.locator("[data-font-controls]")
				.evaluate((element) => getComputedStyle(element).position),
			"fixed",
			"short page: the slider stays pinned during growth",
		);

		const heldValue = dragged.value;
		await page.mouse.up();
		await settleFrames(page);
		const released = await readFontSlider(page);
		assert.equal(released.value, heldValue, "short page: release keeps the value");
		assert.equal(
			await page
				.locator("[data-font-controls]")
				.evaluate((element) => getComputedStyle(element).position),
			"static",
			"short page: release unpins the slider",
		);
		assert.equal(
			await page.locator("[data-font-slider-placeholder]").isHidden(),
			true,
			"short page: release hides the placeholder",
		);
		assert.ok(
			released.slider.top >= released.footer.top - 0.5 &&
				released.slider.bottom <= released.footer.bottom + 0.5,
			"short page: the slider snaps back into the footer slot",
		);
	} finally {
		await context.close();
	}
});

browserTest("short page pins the touch slider during font drag and snaps back", async () => {
	const { context, page } = await newPage({
		viewport: { width: 1280, height: 900 },
		hasTouch: true,
	});
	try {
		await page.goto(`${baseURL}/plain-test`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		await page.evaluate(() => localStorage.clear());
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		assert.equal(
			await page.evaluate(
				() => document.documentElement.scrollHeight <= window.innerHeight + 1,
			),
			true,
			"the test page is shorter than the viewport",
		);

		const initial = await readFontSlider(page);
		const box = await page.locator("[data-font-slider]").boundingBox();
		const min = Number(await page.locator("[data-font-slider]").getAttribute("min"));
		const max = Number(await page.locator("[data-font-slider]").getAttribute("max"));
		const ratio = (Number(initial.value) - min) / (max - min);
		const thumbX = box.x + 6 + (box.width - 12) * ratio;
		const thumbY = box.y + box.height / 2;
		const cdp = await context.newCDPSession(page);
		const touch = (type, points) =>
			cdp.send("Input.dispatchTouchEvent", {
				type,
				touchPoints: points.map((point) => ({
					x: point.x,
					y: point.y,
					id: 1,
					radiusX: 1,
					radiusY: 1,
					force: 1,
				})),
			});

		await touch("touchStart", [{ x: thumbX, y: thumbY }]);
		await settleFrames(page);
		assert.equal(
			await page
				.locator("[data-font-controls]")
				.evaluate((element) => getComputedStyle(element).position),
			"fixed",
			"short page: touch pins the slider",
		);
		assert.equal(
			await page.locator("[data-font-slider-placeholder]").isHidden(),
			false,
			"short page: touch shows the placeholder",
		);

		for (let step = 1; step <= 5; step++) {
			await touch("touchMove", [{ x: thumbX + step * 40, y: thumbY }]);
			await page.waitForTimeout(20);
		}
		await settleFrames(page);
		const dragged = await readFontSlider(page);
		assert.ok(Number(dragged.value) > Number(initial.value), "short page: touch grows the font");
		for (const edge of ["left", "top", "width", "height"]) {
			assert.ok(
				Math.abs(dragged.slider[edge] - initial.slider[edge]) < 0.5,
				`short page: touch slider keeps its ${edge}`,
			);
		}
		assert.equal(dragged.scrollY, 0, "short page: touch does not scroll");

		const heldValue = dragged.value;
		await touch("touchEnd", []);
		await settleFrames(page);
		const released = await readFontSlider(page);
		assert.equal(released.value, heldValue, "short page: touch release keeps the value");
		assert.equal(
			await page
				.locator("[data-font-controls]")
				.evaluate((element) => getComputedStyle(element).position),
			"static",
			"short page: touch release unpins the slider",
		);
		assert.equal(
			await page.locator("[data-font-slider-placeholder]").isHidden(),
			true,
			"short page: touch release hides the placeholder",
		);
		assert.ok(
			released.slider.top >= released.footer.top - 0.5 &&
				released.slider.bottom <= released.footer.bottom + 0.5,
			"short page: touch slider snaps back into the footer slot",
		);
	} finally {
		await context.close();
	}
});

browserTest("lyric slider keeps the first footer row inline at 390px and 320px with the capo grid", async () => {
	const { context, page } = await newPage({ viewport: { width: 390, height: 700 } });
	try {
		await page.goto(`${baseURL}/chord-test-three?chords=on`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		await settleFrames(page);

		const mobile = await readFontSlider(page);
		assert.equal(mobile.bodyFont, 18, "mobile default body size is unchanged");
		assert.ok(Math.abs(mobile.lyricsFont - mobile.bodyFont) < 0.01);
		assert.ok(mobile.slider.width > 96, `the 390px slider fills the footer (${mobile.slider.width}px)`);
		assert.equal(mobile.slider.height, 34);
		assert.ok(mobile.keySelector, "the key selector is present");
		assert.ok(
			mobile.footer.height < 110,
			`the 390px footer stays on one row (${mobile.footer.height}px)`,
		);
		assert.ok(
			Math.abs(mobile.capo.top - (mobile.keySelector.top + 44)) < 0.5,
			"the 390px capo row sits below the key selector",
		);
		assert.ok(
			Math.abs(mobile.slider.left - (mobile.home.right + 10)) < 0.5,
			`the 390px Home gap is 10px (${mobile.slider.left - mobile.home.right}px)`,
		);
		assert.ok(
			Math.abs(mobile.keySelector.left - (mobile.slider.right + 10)) < 0.5,
			`the 390px chord/key gap matches the Home gap (${mobile.keySelector.left - mobile.slider.right}px)`,
		);
		assert.ok(
			Math.abs(mobile.footerLeft.right - mobile.slider.right) < 0.5,
			"the 390px slider reaches the right edge of the footer-left row",
		);
		assert.ok(mobile.scrollWidth <= mobile.clientWidth, "390px has no horizontal overflow");
		assertKeyCapoGrid(mobile, "390px");

		await page.setViewportSize({ width: 320, height: 700 });
		await settleFrames(page);
		const narrow = await readFontSlider(page);
		assert.equal(narrow.bodyFont, 18);
		assert.ok(Math.abs(narrow.lyricsFont - narrow.bodyFont) < 0.01);
		assert.equal(narrow.slider.height, 34);
		assert.ok(narrow.keySelector);
		assert.ok(
			narrow.footer.height < 110,
			`the 320px footer stays on one row (${narrow.footer.height}px)`,
		);
		assert.ok(
			Math.abs(narrow.slider.left - (narrow.home.right + 10)) < 0.5,
			`the 320px Home gap is 10px (${narrow.slider.left - narrow.home.right}px)`,
		);
		assert.ok(
			Math.abs(narrow.keySelector.left - (narrow.slider.right + 10)) < 0.5,
			`the 320px chord/key gap matches the Home gap (${narrow.keySelector.left - narrow.slider.right}px)`,
		);
		assert.ok(
			Math.abs(narrow.footerLeft.right - narrow.slider.right) < 0.5,
			"the 320px slider reaches the right edge of the footer-left row",
		);
		assert.ok(
			Math.abs(narrow.footer.right - narrow.keySelector.right) < 0.5,
			"the 320px key controls reach the right edge of the footer",
		);
		assert.ok(narrow.scrollWidth <= narrow.clientWidth, "320px has no horizontal overflow");
		assert.ok(narrow.slider.left >= 0 && narrow.slider.right <= 320);
		assert.ok(
			narrow.home.left >= 0 && narrow.keySelector.right <= 320,
			"the 320px footer stays on screen",
		);
		assertKeyCapoGrid(narrow, "320px");
	} finally {
		await context.close();
	}
});

browserTest("grown slider fills chorded and chordless footers", async () => {
	const { context, page } = await newPage({ viewport: { width: 1280, height: 600 } });
	try {
		await page.goto(`${baseURL}/chord-test-three?chords=on`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		await page.evaluate(() => localStorage.clear());
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		const scrollToFooter = async () => {
			await page.evaluate(() =>
				window.scrollTo(0, document.documentElement.scrollHeight),
			);
			await settleFrames(page);
		};
		const assertFill = (layout, label) => {
			assert.equal(layout.slider.height, 34, `${label}: slider is 34px tall`);
			assert.ok(
				Math.abs(layout.slider.left - (layout.home.right + 10)) < 0.5,
				`${label}: Home gap is 10px (${layout.slider.left - layout.home.right}px)`,
			);
			assert.ok(
				Math.abs(layout.slider.width - layout.controls.width) < 0.5,
				`${label}: slider fills its control slot`,
			);
			if (layout.keySelector) {
				assert.ok(
					Math.abs(layout.keySelector.left - (layout.slider.right + 10)) < 0.5,
					`${label}: chord/key gap matches the Home gap (${layout.keySelector.left - layout.slider.right}px)`,
				);
				assert.ok(
					layout.footer.height < 110,
					`${label}: footer stays on one row (${layout.footer.height}px)`,
				);
				assertKeyCapoGrid(layout, label);
			} else {
				assert.ok(
					Math.abs(layout.footer.right - layout.slider.right) < 0.5,
					`${label}: chordless slider reaches the footer right edge`,
				);
			}
			assert.ok(
				layout.scrollWidth <= layout.clientWidth,
				`${label}: no horizontal overflow`,
			);
		};
		const growAndCheck = async (label, expectFixed = true) => {
			await scrollToFooter();
			const slider = page.locator("[data-font-slider]");
			await slider.focus();
			await slider.press("Home");
			await settleFrames(page);
			await scrollToFooter();
			const initial = await readFontSlider(page);
			await slider.press("End");
			await settleFrames(page);
			const grown = await readFontSlider(page);
			assert.equal(grown.value, "6", `${label}: slider reaches the top step`);
			if (expectFixed) {
				assert.ok(
					Math.abs(grown.footer.top - initial.footer.top) < 1,
					`${label}: footer stays put while the font grows (${initial.footer.top} to ${grown.footer.top})`,
				);
			}
			assert.equal(
				await page.locator("[data-font-slider-placeholder]").isHidden(),
				true,
				`${label}: the placeholder stays hidden`,
			);
			assertFill(grown, label);
		};

		await growAndCheck("desktop chorded");

		await page.setViewportSize({ width: 390, height: 700 });
		await settleFrames(page);
		await growAndCheck("mobile chorded");

		await page.setViewportSize({ width: 1280, height: 600 });
		await page.goto(`${baseURL}/plain-test`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		await settleFrames(page);
		assert.equal(
			(await readFontSlider(page)).keySelector,
			null,
			"the chordless song has no key selector",
		);
		assert.equal(
			(await readFontSlider(page)).capo,
			null,
			"the chordless song has no capo control",
		);
		await growAndCheck("desktop chordless", false);

		await page.setViewportSize({ width: 390, height: 700 });
		await settleFrames(page);
		await growAndCheck("mobile chordless", false);
	} finally {
		await context.close();
	}
});

browserTest("duet columns align rows and stack with labels on mobile", async () => {
	const { context, page } = await newPage({ viewport: { width: 1280, height: 900 } });
	try {
		await page.goto(`${baseURL}/duet-test?chords=on`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("[data-font-controls]:not([hidden])");
		await settleFrames(page);

		const readDuet = () =>
			page.evaluate(() => {
				const article = document.querySelector(".lyrics.is-selected");
				const duet = article.querySelector(".lyric-duet");
				const rows = [...duet.querySelectorAll(".lyric-duet-row")];
				const cells = (row) =>
					[...row.querySelectorAll(".lyric-duet-cell")].map((cell) => {
						const rect = cell.getBoundingClientRect();
						const chord = cell.querySelector(".lyric-chord");
						const text = cell.querySelector(".lyric-text");
						return {
							top: rect.top,
							bottom: rect.bottom,
							left: rect.left,
							width: rect.width,
							text: cell.innerText,
							textTop: text?.getBoundingClientRect().top ?? null,
							color: getComputedStyle(cell).color,
							chord: chord?.textContent ?? null,
							chordDisplay: chord ? getComputedStyle(chord).display : null,
						};
					});
				const legend = article.querySelector(".lyric-legend");
				return {
					display: getComputedStyle(duet).display,
					columns: getComputedStyle(duet).gridTemplateColumns,
					labels: [...article.querySelectorAll(".lyric-legend-item")].map((node) => ({
						text: node.textContent,
						color: getComputedStyle(node).color,
					})),
					legendTop: legend.getBoundingClientRect().top,
					firstPartTop: article
						.querySelector(".lyric-part")
						.getBoundingClientRect().top,
					labelSize: Number.parseFloat(
						getComputedStyle(legend.querySelector(".lyric-legend-item")).fontSize,
					),
					sectionSize: Number.parseFloat(
						getComputedStyle(article.querySelector(".lyric-part h2")).fontSize,
					),
					rowCount: rows.length,
					first: cells(rows[0]),
					second: cells(rows[1]),
					overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
				};
			});

		const desktop = await readDuet();
		assert.equal(desktop.display, "grid");
		assert.equal(desktop.labels.length, 2);
		assert.deepEqual(
			desktop.labels.map((label) => label.text),
			["Guys", "Girls"],
		);
		assert.ok(desktop.legendTop < desktop.firstPartTop, "legend sits above all lyric parts");
		assert.equal(desktop.rowCount, 2);
		assert.equal(desktop.first.length, 2);
		assert.ok(
			Math.abs(desktop.first[0].top - desktop.first[1].top) < 0.5,
			"desktop duet cells share a row",
		);
		assert.ok(desktop.first[0].left < desktop.first[1].left, "desktop columns are side by side");
		assert.notEqual(desktop.labels[0].color, desktop.labels[1].color, "part labels use different colors");
		assert.equal(desktop.labels[0].color, desktop.first[0].color, "first part lyrics match its label color");
		assert.equal(desktop.labels[1].color, desktop.first[1].color, "second part lyrics match its label color");
		assert.equal(desktop.first[0].chord, "C");
		assert.equal(desktop.first[1].chord, "C");
		assert.ok(
			Math.abs(desktop.second[0].textTop - desktop.second[1].textTop) < 0.5,
			"desktop lyrics align when only one column has chords",
		);
		assert.ok(
			desktop.labelSize < desktop.sectionSize * 0.9,
			`duet labels are smaller than section labels (${desktop.labelSize}px vs ${desktop.sectionSize}px)`,
		);
		assert.equal(desktop.overflow, false, "desktop duet has no horizontal overflow");

		await page.setViewportSize({ width: 390, height: 700 });
		await settleFrames(page);
		const mobile = await readDuet();
		assert.equal(mobile.display, "block");
		assert.equal(mobile.rowCount, 2);
		assert.equal(mobile.labels.length, 2, "mobile keeps the part labels at the top");
		assert.ok(mobile.legendTop < mobile.firstPartTop, "mobile legend sits above all lyric parts");
		assert.equal(mobile.labels[0].color, mobile.first[0].color, "mobile first part keeps its color");
		assert.equal(mobile.labels[1].color, mobile.first[1].color, "mobile second part keeps its color");
		assert.ok(
			mobile.first[1].top > mobile.first[0].bottom,
			"mobile duet cells stack instead of sharing a row",
		);
		assert.equal(mobile.first[0].chordDisplay, "block");
		assert.equal(mobile.first[1].chordDisplay, "none", "mobile hides the lower cell chord");
		assert.ok(
			mobile.first[1].top - mobile.first[0].bottom < 8,
			"mobile stacked lyrics sit close together",
		);
		assert.equal(mobile.overflow, false, "mobile duet has no horizontal overflow");

		await page.setViewportSize({ width: 320, height: 700 });
		await settleFrames(page);
		const narrow = await readDuet();
		assert.equal(narrow.display, "block");
		assert.equal(narrow.labels.length, 2);
		assert.ok(narrow.first[1].top > narrow.first[0].bottom);
		assert.equal(narrow.first[1].chordDisplay, "none");
		assert.equal(narrow.overflow, false, "320px duet has no horizontal overflow");
	} finally {
		await context.close();
	}
});

browserTest("503 and transport failures keep DOM and URL and offer a retry", async () => {
	const { context, page } = await newPage();
	try {
		await openHome(page);
		const historyLength = await page.evaluate(() => history.length);
		await context.route("**/amazing-grace", (route) =>
			route.fulfill({ status: 503, contentType: "text/html", body: "<h1>down</h1>" }),
		);
		await page.locator(".song-link").first().click();
		await page.waitForSelector("[data-nav-error]");
		assert.equal(new URL(page.url()).pathname, "/");
		assert.equal(await page.locator(".song-list").count(), 1);
		assert.equal(await page.evaluate(() => history.length), historyLength);
		assert.equal(await page.locator("[data-nav-error] a").getAttribute("href"), "/amazing-grace");
		await context.unroute("**/amazing-grace");
		await context.route("**/chord-test", (route) => route.abort("failed"));
		await page.locator('a.song-link[href="/chord-test"]').click();
		await page.waitForSelector("[data-nav-error]");
		assert.equal(new URL(page.url()).pathname, "/");
		assert.equal(await page.locator(".song-list").count(), 1);
		assert.equal(await page.locator("[data-nav-error] a").getAttribute("href"), "/chord-test");
		await context.unroute("**/chord-test");
		await context.route("**/?tag=*", (route) =>
			route.fulfill({ status: 503, contentType: "text/html", body: "<h1>down</h1>" }),
		);
		await page.click(".tag-filter summary");
		await page.locator('.tag-option input[value="test"]').check();
		await page.waitForSelector("[data-nav-error]");
		assert.equal(new URL(page.url()).search, "");
		assert.equal(await page.locator(".song-link").count(), 8);
		assert.equal(await page.locator("[data-nav-error] a").getAttribute("href"), "/?tag=test");
	} finally {
		await context.close();
	}
});

browserTest("latest tap wins and an aborted request is not an error", async () => {
	const { context, page } = await newPage();
	try {
		await openHome(page);
		let aborted = 0;
		page.on("requestfailed", (request) => {
			if (request.url().includes("/amazing-grace")) aborted++;
		});
		await context.route("**/amazing-grace", async (route) => {
			await sleep(900);
			await route.continue().catch(() => {});
		});
		await context.route("**/chord-test", async (route) => {
			await sleep(80);
			await route.continue().catch(() => {});
		});
		await page.locator('a.song-link[href="/amazing-grace"]').click();
		await page.locator('a.song-link[href="/chord-test"]').click();
		await page.waitForSelector(".song-page");
		assert.equal(new URL(page.url()).pathname, "/chord-test");
		assert.equal(await page.locator("[data-nav-error]").count(), 0);
		assert.equal(aborted, 1);
	} finally {
		await context.close();
	}
});

browserTest("page swaps focus the heading and filter swaps keep keyboard focus", async () => {
	const { context, page } = await newPage();
	try {
		await openHome(page);
		await page.locator(".song-link").first().focus();
		await page.keyboard.press("Enter");
		await page.waitForSelector(".song-page");
		assert.equal(
			await page.evaluate(() => document.activeElement?.hasAttribute("data-page-heading")),
			true,
		);
		await page.locator(".home-link").click();
		await page.waitForSelector(".song-list");
		await page.click(".tag-filter summary");
		await page.locator('.tag-option input[value="test"]').check();
		await page.waitForURL((url) => url.searchParams.get("tag") === "test");
		assert.equal(
			await page.evaluate(() => document.activeElement?.getAttribute("name")),
			"tag",
		);
	} finally {
		await context.close();
	}
});

browserTest("filtered Home context survives song links, key/chords, and Home", async () => {
	const { context, page } = await newPage();
	try {
		await page.goto(`${baseURL}/?tag=test`, { waitUntil: "load" });
		await page.waitForSelector(".song-list");
		assert.equal(
			await page.locator(".song-link").first().getAttribute("href"),
			"/chord-test?tag=test",
		);
		await page.locator(".song-link").first().click();
		await page.waitForSelector(".song-page");
		assert.match(page.url(), /\/chord-test\?tag=test$/);
		assert.equal(await page.locator(".home-link").getAttribute("href"), "/?tag=test");
		assert.deepEqual(
			await page.locator('form.key-form input[name="tag"]').evaluateAll((nodes) =>
				nodes.map((node) => node.value),
			),
			["test"],
		);
		await page.selectOption("#song-key", "D");
		await page.locator("#show-chords").check();
		await page.waitForFunction(() =>
			location.search.includes("key=D") && location.search.includes("chords=on"),
		);
		assert.match(page.url(), /\/chord-test\?tag=test&key=D&chords=on$/);
		await page.locator(".home-link").click();
		await page.waitForSelector(".song-list");
		assert.equal(new URL(page.url()).search, "?tag=test");
		assert.deepEqual(
			await page.locator(".tag-option input:checked").evaluateAll((nodes) =>
				nodes.map((node) => node.value),
			),
			["test"],
		);
	} finally {
		await context.close();
	}
});

browserTest("no-JS tag and key/chords forms submit GET state", async () => {
	const { context, page } = await newPage({ javaScriptEnabled: false });
	try {
		await page.goto(`${baseURL}/`, { waitUntil: "load" });
		await page.click(".tag-filter summary");
		await page.locator('.tag-option input[value="test"]').check();
		await page.click(".filter-submit");
		await page.waitForURL((url) => url.searchParams.get("tag") === "test");
		assert.equal(await page.locator(".song-link").count(), 5);
		await page.locator(".song-link").first().click();
		await page.waitForSelector(".song-page");
		assert.equal(new URL(page.url()).search, "?tag=test");
		assert.equal(await page.locator(".home-link").getAttribute("href"), "/?tag=test");
		assert.equal(await page.locator("[data-font-controls]").isVisible(), false);
		assert.equal(
			await page.locator("[data-font-controls] input[type=range]").count(),
			1,
			"the native slider is present in the no-JS markup",
		);
		assert.equal(
			await page.locator("[data-font-controls] input[type=range]").isVisible(),
			false,
			"the slider stays hidden without JavaScript",
		);
		assert.equal(
			await page.getByRole("slider", { name: "Lyric font size" }).count(),
			0,
			"the hidden slider is not exposed without JavaScript",
		);
		assert.equal(
			await page.locator("[data-font-action], .font-button").count(),
			0,
			"no separate visible font buttons remain",
		);
		assert.equal(
			await page.locator("#song-lyrics").evaluate((element) => getComputedStyle(element).fontSize),
			"20px",
			"no-JS lyrics keep the default size",
		);
		assert.equal(await page.locator(".key-submit").isVisible(), true);
		await page.selectOption("#song-key", "D");
		await page.locator("#show-chords").check();
		await page.click(".key-submit");
		await page.waitForFunction(() => location.search.includes("key=D"));
		assert.match(new URL(page.url()).search, /tag=test/);
		assert.match(new URL(page.url()).search, /chords=on/);
		assert.equal(await page.locator("#song-key").inputValue(), "D");
		assert.equal(await page.locator("#show-chords").isChecked(), true);
		assert.deepEqual(
			await page.locator("#song-lyrics .lyrics").evaluateAll((nodes) =>
				nodes.filter((node) => getComputedStyle(node).display !== "none").map((node) => node.dataset.lyricsKey),
			),
			["D"],
		);
		assert.equal(await page.locator("#capo-on").isVisible(), true);
		assert.equal(await page.locator("#capo-on").isChecked(), false);
		assert.equal(await page.locator("#song-capo").inputValue(), "0");
		await page.selectOption("#song-capo", "4");
		await page.locator("#capo-on").check();
		await page.click(".key-submit");
		await page.waitForFunction(() => location.search.includes("capo=4") && location.search.includes("capoOn=on"));
		const nativeCapoURL = new URL(page.url()).search;
		assert.match(nativeCapoURL, /tag=test/);
		assert.match(nativeCapoURL, /key=D/);
		assert.match(nativeCapoURL, /capo=4/);
		assert.match(nativeCapoURL, /capoOn=on/);
		assert.match(nativeCapoURL, /chords=on/);
		assert.equal(await page.locator("#song-capo").inputValue(), "4");
		assert.equal(await page.locator("#capo-on").isChecked(), true);
		assert.deepEqual(
			await page.locator("#song-lyrics .lyrics.is-selected").evaluate((node) => [
				node.dataset.lyricsKey,
				node.querySelector(".lyric-chord")?.textContent ?? "",
			]),
			["Bb", "Bb"],
			"capo 4 maps sounding D to Bb shapes",
		);

		await page.setViewportSize({ width: 390, height: 700 });
		const noJsFooter = await readFontSlider(page);
		assert.equal(noJsFooter.controlsDisplay, "none", "no-JS controls take no space");
		assert.ok(
			noJsFooter.footer.height < 110,
			`the no-JS footer stays on one row (${noJsFooter.footer.height}px)`,
		);
		assert.ok(noJsFooter.home.left >= 0, "the no-JS Home link stays on screen");
		assert.ok(
			Math.abs(noJsFooter.keySelector.left - (noJsFooter.footerLeft.right + 10)) < 0.5,
			`the no-JS footer keeps its 10px gap (${noJsFooter.keySelector.left - noJsFooter.footerLeft.right}px)`,
		);
		assert.ok(
			noJsFooter.scrollWidth <= noJsFooter.clientWidth,
			"the no-JS footer does not overflow",
		);
		assertKeyCapoGrid(noJsFooter, "no-JS 390px");
	} finally {
		await context.close();
	}
});

browserTest("capo toggle maps sounding keys to shapes and updates the URL without a request", async () => {
	const { context, page } = await newPage();
	try {
		await page.goto(`${baseURL}/capo-test?chords=on`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("[data-font-controls]:not([hidden])");

		assert.equal(await page.getByRole("combobox", { name: "Capo" }).count(), 1);
		assert.equal(await page.getByRole("checkbox", { name: "Apply capo" }).count(), 1);
		assert.equal(await page.locator("#capo-on").isChecked(), false, "capo toggle defaults off");
		assert.equal(await page.locator("#song-key").inputValue(), "F");
		assert.equal(await page.locator("#song-capo").inputValue(), "3");
		const labels = await page
			.locator("#song-capo option")
			.evaluateAll((nodes) => nodes.map((node) => node.textContent));
		assert.deepEqual(labels, [
			"No capo",
			"1st fret",
			"2nd fret",
			"3rd fret",
			"4th fret",
			"5th fret",
			"6th fret",
			"7th fret",
			"8th fret",
			"9th fret",
			"10th fret",
			"11th fret",
			"12th fret",
		]);
		const selected = () =>
			page.locator("#song-lyrics .lyrics.is-selected").evaluate((node) => ({
				key: node.dataset.lyricsKey,
				chord: node.querySelector(".lyric-chord")?.textContent ?? "",
			}));
		assert.deepEqual(await selected(), { key: "F", chord: "F" }, "capo off shows F shapes");

		const styles = await page.evaluate(() => {
			const read = (selector) => {
				const element = document.querySelector(selector);
				const computed = getComputedStyle(element);
				const rect = element.getBoundingClientRect();
				return {
					height: rect.height,
					borderWidth: computed.borderTopWidth,
					borderStyle: computed.borderTopStyle,
					borderColor: computed.borderTopColor,
					paddingTop: computed.paddingTop,
					paddingRight: computed.paddingRight,
					paddingBottom: computed.paddingBottom,
					paddingLeft: computed.paddingLeft,
					fontFamily: computed.fontFamily,
					fontSize: computed.fontSize,
					fontWeight: computed.fontWeight,
					backgroundColor: computed.backgroundColor,
					borderRadius: computed.borderTopLeftRadius,
				};
			};
			return { key: read("#song-key"), capo: read("#song-capo"), capoOn: read("#capo-on") };
		});
		for (const property of [
			"height",
			"borderWidth",
			"borderStyle",
			"borderColor",
			"paddingTop",
			"paddingRight",
			"paddingBottom",
			"paddingLeft",
			"fontFamily",
			"fontSize",
			"fontWeight",
			"backgroundColor",
			"borderRadius",
		]) {
			assert.equal(styles.capo[property], styles.key[property], `capo matches key ${property}`);
		}
		assert.equal(styles.capoOn.height, 34, "capo toggle matches control height");
		assertKeyCapoGrid(await readFontSlider(page), "desktop 1280px");

		const historyLength = await page.evaluate(() => history.length);
		await page.evaluate(() => history.replaceState({ capoTest: 1 }, "", location.href));
		let songRequests = 0;
		page.on("request", (request) => {
			if (new URL(request.url()).pathname === "/capo-test") songRequests++;
		});

		await page.locator("#capo-on").check();
		await page.waitForFunction(() => location.search.includes("capoOn=on"));
		assert.equal(await page.locator("#song-key").inputValue(), "F", "toggling keeps the key value");
		assert.deepEqual(await selected(), { key: "D", chord: "D" }, "F capo 3 on shows D shapes");
		let url = new URL(page.url());
		assert.equal(url.searchParams.get("key"), "F");
		assert.equal(url.searchParams.get("capo"), null, "default capo stays out of the URL");
		assert.equal(url.searchParams.get("capoOn"), "on");
		assert.equal(songRequests, 0, "toggle causes no request");
		assert.equal(await page.evaluate(() => history.length), historyLength, "toggle does not push history");
		assert.deepEqual(await page.evaluate(() => history.state), { capoTest: 1 }, "toggle preserves history state");

		await page.selectOption("#song-capo", "5");
		await page.waitForFunction(() => location.search.includes("capo=5"));
		assert.equal(await page.locator("#song-key").inputValue(), "F");
		assert.deepEqual(await selected(), { key: "C", chord: "C" }, "F capo 5 on shows C shapes");
		assert.equal(songRequests, 0, "capo change causes no request");

		await page.selectOption("#song-capo", "3");
		await page.selectOption("#song-key", "G");
		await page.waitForFunction(() => location.search.includes("key=G"));
		assert.deepEqual(await selected(), { key: "E", chord: "E" }, "G capo 3 on shows E shapes");
		assert.equal(await page.getByRole("combobox", { name: "Key" }).inputValue(), "G");
		assert.equal(new URL(page.url()).searchParams.get("capo"), null, "default capo 3 stays out of the URL");
		assert.equal(songRequests, 0, "key change causes no request");

		await page.locator("#capo-on").uncheck();
		await page.waitForFunction(() => !location.search.includes("capoOn="));
		assert.equal(await page.locator("#song-key").inputValue(), "G", "toggling off keeps the key value");
		assert.deepEqual(await selected(), { key: "G", chord: "G" }, "capo off shows G shapes");
		url = new URL(page.url());
		assert.equal(url.searchParams.get("capo"), null, "default capo 3 stays out of the URL");
		assert.equal(songRequests, 0, "toggle off causes no request");

		await page.locator("#capo-on").check();
		await page.waitForFunction(() => location.search.includes("capoOn=on"));
		assert.equal(await page.locator("#song-key").inputValue(), "G");
		assert.deepEqual(await selected(), { key: "E", chord: "E" }, "toggling on again restores E shapes");

		await page.selectOption("#song-capo", "0");
		await page.waitForFunction(() => location.search.includes("capo=0"));
		assert.equal(await page.locator("#song-capo").inputValue(), "0");
		assert.deepEqual(await selected(), { key: "G", chord: "G" }, "capo zero keeps G shapes");
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector(".song-page");
		url = new URL(page.url());
		assert.equal(url.searchParams.get("capo"), "0", "explicit capo=0 survives reload");
		assert.equal(url.searchParams.get("capoOn"), "on");
		assert.equal(await page.locator("#song-capo").inputValue(), "0");
		assert.equal(await page.locator("#capo-on").isChecked(), true);
		assert.equal(await page.locator("#song-key").inputValue(), "G");
		assert.deepEqual(await selected(), { key: "G", chord: "G" });
		assert.equal(
			await page.locator("#song-lyrics .lyrics").count(),
			12,
			"all key variants remain",
		);
	} finally {
		await context.close();
	}
});

browserTest("chord toggle keeps the footer in place without reserving hidden height", async () => {
	const { context, page } = await newPage({ viewport: { width: 1280, height: 600 } });
	try {
		const settle = () =>
			page.evaluate(
				() =>
					new Promise((resolve) =>
						requestAnimationFrame(() => requestAnimationFrame(resolve)),
					),
			);
		const scrollToControls = async () => {
			await page.evaluate(() =>
				window.scrollTo(0, document.documentElement.scrollHeight),
			);
			await settle();
		};
		const setChords = async (shown) => {
			if ((await page.locator("#show-chords").isChecked()) !== shown) {
				await page.locator("#show-chords").click();
			}
			await settle();
		};
		const readLayout = () =>
			page.evaluate(() => {
				const footer = document.querySelector(".site-footer.song-footer");
				const controls = document.querySelector(".key-selector");
				const lyrics = document.querySelector("#song-lyrics");
				const selected = document.querySelector("#song-lyrics .lyrics.is-selected");
				const lines = selected.querySelectorAll(".lyric-part p");
				const lastLine = lines[lines.length - 1];
				const box = (element) => {
					const rect = element.getBoundingClientRect();
					return {
						documentTop: rect.top + window.scrollY,
						documentBottom: rect.bottom + window.scrollY,
						viewportTop: rect.top,
						height: rect.height,
					};
				};
				return {
					scrollY: window.scrollY,
					footer: box(footer),
					controls: box(controls),
					lyricsHeight: box(lyrics).height,
					selectedHeight: box(selected).height,
					lastLineBottom: box(lastLine).documentBottom,
					hidden: selected.classList.contains("chords-hidden"),
					mirrorCount: document.querySelectorAll("#song-lyrics .lyrics-mirror").length,
				};
			});
		const assertFooterFixed = (before, after, label) => {
			for (const part of ["footer", "controls"]) {
				assert.ok(
					Math.abs(after[part].viewportTop - before[part].viewportTop) < 1,
					`${label}: ${part} stays at the same viewport position (${before[part].viewportTop} to ${after[part].viewportTop})`,
				);
			}
			assert.equal(after.mirrorCount, 0, `${label}: no measurement mirror`);
		};
		const assertNoReserve = (layout, label) => {
			assert.ok(
				Math.abs(layout.lyricsHeight - layout.selectedHeight) < 1,
				`${label}: lyrics height matches the selected article with no reserved hidden height (${layout.lyricsHeight}px vs ${layout.selectedHeight}px)`,
			);
		};
		const assertCompact = (hidden, shown, label) => {
			assert.equal(hidden.hidden, true, `${label}: chords are hidden`);
			assert.equal(shown.hidden, false, `${label}: chords are shown`);
			assert.ok(
				hidden.selectedHeight < shown.selectedHeight - 4,
				`${label}: hidden lyrics are compact`,
			);
			assert.ok(
				hidden.lastLineBottom < shown.lastLineBottom - 4,
				`${label}: hidden lyrics end above the shown lyrics`,
			);
		};
		const assertScrollFollowsHeight = (before, after, label) => {
			const heightDelta = after.selectedHeight - before.selectedHeight;
			const scrollDelta = after.scrollY - before.scrollY;
			assert.ok(
				Math.abs(scrollDelta - heightDelta) < 2,
				`${label}: scroll compensates the height change (${scrollDelta}px vs ${heightDelta}px)`,
			);
			assert.ok(
				Math.abs(after.footer.documentTop - before.footer.documentTop) > 4,
				`${label}: footer moves in the document`,
			);
		};

		await page.goto(`${baseURL}/chord-test-three?chords=on`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await page.waitForSelector("#show-chords");
		assert.equal(
			await page.locator("#song-lyrics .lyrics-mirror").count(),
			0,
			"the page starts without a mirror",
		);
		const fontSlider = page.getByRole("slider", { name: "Lyric font size" });
		await fontSlider.focus();
		await fontSlider.press("ArrowRight");
		await fontSlider.press("ArrowRight");
		await settle();
		assert.equal(await fontStep(page), "2");
		await page.evaluate(() => window.scrollTo(0, 0));
		await settle();

		const offscreenFooter = await page.evaluate(() => ({
			top: document.querySelector(".site-footer.song-footer").getBoundingClientRect().top,
			viewport: window.innerHeight,
		}));
		assert.ok(
			offscreenFooter.top > offscreenFooter.viewport,
			"the footer starts below the viewport",
		);
		await page.evaluate(() => document.querySelector("#show-chords").click());
		await settle();
		assert.equal(
			await page.evaluate(() => window.scrollY),
			0,
			"an off-screen footer does not pull the page",
		);
		await page.evaluate(() => document.querySelector("#show-chords").click());
		await settle();

		await scrollToControls();
		const desktopShown = await readLayout();
		assert.ok(desktopShown.scrollY > 0, "desktop page is scrolled to the controls");
		assertNoReserve(desktopShown, "desktop shown");
		await setChords(false);
		const desktopHidden = await readLayout();
		assertCompact(desktopHidden, desktopShown, "desktop chords hidden");
		assertFooterFixed(desktopShown, desktopHidden, "desktop chords hidden");
		assertNoReserve(desktopHidden, "desktop hidden");
		assertScrollFollowsHeight(desktopShown, desktopHidden, "desktop chords hidden");
		await setChords(true);
		const desktopShownAgain = await readLayout();
		assertCompact(desktopHidden, desktopShownAgain, "desktop chords shown");
		assertFooterFixed(desktopHidden, desktopShownAgain, "desktop chords shown");
		assertNoReserve(desktopShownAgain, "desktop shown again");
		assertScrollFollowsHeight(desktopHidden, desktopShownAgain, "desktop chords shown");

		await page.selectOption("#song-key", "D");
		await page.waitForFunction(() =>
			document
				.querySelector("#song-lyrics .lyrics.is-selected")
				?.dataset.lyricsKey === "D",
		);
		await settle();
		await scrollToControls();
		const keyShown = await readLayout();
		assertNoReserve(keyShown, "changed key shown");
		await setChords(false);
		const keyHidden = await readLayout();
		assertCompact(keyHidden, keyShown, "changed key");
		assertFooterFixed(keyShown, keyHidden, "changed key");
		assertNoReserve(keyHidden, "changed key hidden");
		assert.equal(
			await page.locator("#song-lyrics .lyrics-mirror").count(),
			0,
			"changed key has no mirror",
		);

		await page.setViewportSize({ width: 390, height: 700 });
		await settle();
		await scrollToControls();
		const mobileHidden = await readLayout();
		assert.ok(mobileHidden.scrollY > 0, "mobile page is scrolled to the controls");
		await setChords(true);
		const mobileShown = await readLayout();
		assertCompact(mobileHidden, mobileShown, "mobile width");
		assertFooterFixed(mobileHidden, mobileShown, "mobile width");
		assertNoReserve(mobileShown, "mobile width");

		await page.locator(".home-link").click();
		await page.waitForSelector(".song-list");
		await page.locator('a.song-link[href="/chord-test-three"]').click();
		await page.waitForSelector(".song-page");
		await page.waitForSelector("#show-chords");
		await scrollToControls();
		const htmxHidden = await readLayout();
		await setChords(true);
		const htmxShown = await readLayout();
		assertCompact(htmxHidden, htmxShown, "htmx navigation");
		assertFooterFixed(htmxHidden, htmxShown, "htmx navigation");
		assertNoReserve(htmxShown, "htmx navigation");

		await page.goto(`${baseURL}/chord-test-three`, { waitUntil: "load" });
		await page.waitForSelector(".song-page");
		await scrollToControls();
		const directHidden = await readLayout();
		assert.equal(directHidden.hidden, true);
		assertNoReserve(directHidden, "direct hidden URL");
		await setChords(true);
		const directShown = await readLayout();
		assertCompact(directHidden, directShown, "direct hidden URL");
		assertFooterFixed(directHidden, directShown, "direct hidden URL");
		assertNoReserve(directShown, "direct hidden URL shown");
	} finally {
		await context.close();
	}
});

browserTest("native tag submit remains available when the htmx asset fails", async () => {
	const { context, page } = await newPage();
	try {
		await context.route("**/static/htmx.min.js*", (route) => route.abort("failed"));
		await page.goto(`${baseURL}/`, { waitUntil: "load" });
		await page.waitForSelector(".song-list");
		assert.equal(await page.evaluate(() => typeof window.htmx), "undefined");
		await page.click(".tag-filter summary");
		assert.equal(await page.locator(".filter-submit").isVisible(), true);
		await page.locator('.tag-option input[value="test"]').check();
		await page.click(".filter-submit");
		await page.waitForURL((url) => url.searchParams.get("tag") === "test");
		assert.equal(await page.locator(".song-link").count(), 5);
	} finally {
		await context.close();
	}
});

browserTest("navigation starts no static title frame and stops the roll immediately", async () => {
	const { context, page } = await newPage();
	try {
		await context.route("**/amazing-grace", async (route) => {
			await sleep(500);
			await route.continue().catch(() => {});
		});
		await openHome(page);
		await sleep(200);
		assert.ok((await page.locator(".title-slot.is-rolling").count()) > 0);
		await page.locator(".song-link").first().click();
		await sleep(100);
		assert.equal(await page.locator(".title-slot.is-rolling").count(), 0);
		await page.waitForSelector(".song-page");
		await context.unroute("**/amazing-grace");
		await page.locator(".home-link").click();
		await page.waitForSelector(".song-list");
		await page.evaluate(() => {
			window.__firstPaint = null;
			document.addEventListener("htmx:after:settle", () => {
				requestAnimationFrame(() => {
					window.__firstPaint = document.querySelectorAll(".title-slot.is-rolling").length;
				});
			});
		});
		await page.locator(".song-link").first().click();
		await page.waitForSelector(".song-page");
		await page.locator(".home-link").click();
		await page.waitForSelector(".song-list");
		await sleep(100);
		assert.ok((await page.evaluate(() => window.__firstPaint)) > 0);
		assert.equal(await page.locator(".title-roll-trigger").getAttribute("aria-label"), "Bounce the Songs heading");
		await page.reload({ waitUntil: "load" });
		await sleep(50);
		const timings = await page.locator(".song-link").evaluateAll((nodes) =>
			nodes.slice(0, 6).map((node) => {
				const timing = node.getAnimations()[0]?.effect.getTiming();
				return { delay: timing?.delay, duration: timing?.duration };
			}),
		);
		assert.deepEqual(
			timings.map((timing) => timing.delay),
			[200, 300, 400, 500, 600, 700],
		);
		assert.deepEqual(
			timings.map((timing) => timing.duration),
			[900, 900, 900, 900, 900, 900],
		);
	} finally {
		await context.close();
	}
});

browserTest("late font readiness cannot snap the first title letter", async () => {
	const { context, page } = await newPage({
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
	});
	try {
		await page.addInitScript(() => {
			window.__lateFontEvents = 0;
			let injected = false;
			const inject = () => {
				if (injected) return;
				injected = true;
				window.__lateFontEvents++;
				document.fonts.dispatchEvent(new Event("loadingdone"));
			};
			const watch = () => {
				// The old vendor path exposes the S in .rn-value. Dispatch the font
				// event before its first commit so a refresh cannot hide the reset.
				const observer = new MutationObserver(() => {
					const value = document.querySelector('[data-letter="S"] .rn-value');
					if (!value || value.textContent !== "S") return;
					observer.disconnect();
					inject();
				});
				observer.observe(document.documentElement, {
					childList: true,
					characterData: true,
					subtree: true,
				});
				// The deterministic reel has no vendor readiness node, so also fire
				// the same event while its first animation is running.
				const timer = setInterval(() => {
					if (!document.querySelector('[data-letter="S"] .title-reel')) return;
					clearInterval(timer);
					inject();
				}, 100);
			};
			if (document.readyState === "loading") {
				document.addEventListener("DOMContentLoaded", watch, { once: true });
			} else watch();
		});
		await page.goto(`${baseURL}/`, { waitUntil: "load" });
		await page.waitForSelector(".title-slot.is-rolling");

		const readFirstLetter = () => {
			const letter = document.querySelector('[data-letter="S"]');
			if (!letter) return null;
			const running = letter
				.getAnimations({ subtree: true })
				.filter(
					(animation) =>
						animation.playState === "running" &&
						(animation.effect.getTiming().duration ?? 0) > 0,
				);
			if (!running.length) return null;
			return {
				count: running.length,
				duration: running[0].effect.getTiming().duration,
				currentTime: running[0].currentTime,
				faces: letter.querySelectorAll(".title-face").length,
			};
		};

		const first = await page.waitForFunction(readFirstLetter, null, {
			timeout: 1500,
		});
		const started = await first.jsonValue();
		assert.ok(started.duration > 2000, "the first letter keeps its full roll");
		assert.ok(started.faces > 1, "the first letter rolls through a reel");

		await sleep(450);
		const later = await page.evaluate(readFirstLetter);
		assert.ok(later, "the first letter is still rolling after the font event");
		assert.equal(later.duration, started.duration);
		assert.ok(later.currentTime > started.currentTime);
		assert.equal(
			await page.evaluate(() => window.__lateFontEvents),
			1,
			"the test delivered one late font readiness event",
		);
	} finally {
		await context.close();
	}
});

browserTest("title reels keep the fixed stagger and longest roll", async () => {
	const { context, page } = await newPage();
	try {
		await openHome(page);
		const rolls = await page.waitForFunction(
			() => {
				const letters = [...document.querySelectorAll("[data-letter]")];
				const animations = letters.map((letter) => {
					const track = letter.querySelector(".title-track");
					return track?.getAnimations()[0] ?? null;
				});
				if (!animations.every(Boolean)) return null;
				return letters.map((letter, index) => ({
					letter: letter.dataset.letter,
					delay: animations[index].effect.getTiming().delay,
					duration: animations[index].effect.getTiming().duration,
					faces: [...letter.querySelectorAll(".title-face")].map(
						(face) => face.textContent,
					),
				}));
			},
			null,
			{ timeout: 2000 },
		);
		const result = await rolls.jsonValue();
		assert.deepEqual(
			result.map((roll) => roll.delay),
			[0, 200, 400, 600, 800],
		);
		assert.deepEqual(
			result.map((roll) => roll.duration),
			[2250, 1776, 1658, 829, 2250],
		);
		assert.deepEqual(
			result.map((roll) => roll.letter),
			["S", "o", "n", "g", "s"],
		);
		for (const roll of result) {
			assert.equal(roll.faces[0], " ");
			assert.equal(roll.faces.at(-1), roll.letter);
		}
		const readGeometry = () => {
			const trigger = document.querySelector(".title-roll-trigger");
			const rect = (element) => {
				const box = element.getBoundingClientRect();
				return { x: box.x, y: box.y, width: box.width, height: box.height };
			};
			return {
				trigger: rect(trigger),
				slots: [...trigger.querySelectorAll(".title-slot")].map(rect),
			};
		};
		const geometry = await page.evaluate(readGeometry);
		await page.waitForFunction(
			() => {
				const title = document.querySelector("[data-rolling-title]");
				return (
					title &&
					!title.querySelector(".title-slot.is-rolling") &&
					!title.querySelector(".title-reel")
				);
			},
			null,
			{ timeout: 6000 },
		);
		const settled = await page.evaluate(() => {
			const title = document.querySelector("[data-rolling-title]");
			const trigger = document.querySelector(".title-roll-trigger");
			const rect = (element) => {
				const box = element.getBoundingClientRect();
				return { x: box.x, y: box.y, width: box.width, height: box.height };
			};
			return {
				trigger: rect(trigger),
				slots: [...trigger.querySelectorAll(".title-slot")].map(rect),
				sizers: [...title.querySelectorAll(".title-sizer")].map((element) => ({
					text: element.textContent,
					visibility: getComputedStyle(element).visibility,
				})),
				reels: title.querySelectorAll(".title-reel").length,
				faces: title.querySelectorAll(".title-face").length,
				rolling: title.querySelectorAll(".title-slot.is-rolling").length,
				animations: title.getAnimations({ subtree: true }).length,
			};
		});
		assert.deepEqual(settled.trigger, geometry.trigger, "trigger geometry is stable");
		assert.deepEqual(settled.slots, geometry.slots, "letter slots stay in place");
		assert.deepEqual(
			settled.sizers.map((sizer) => sizer.text),
			["S", "o", "n", "g", "s"],
		);
		assert.ok(
			settled.sizers.every((sizer) => sizer.visibility === "visible"),
			"the static glyphs are shown",
		);
		assert.equal(settled.rolling, 0, "no slot is left rolling");
		assert.equal(settled.reels, 0, "finished reels are removed");
		assert.equal(settled.faces, 0, "temporary faces are removed");
		assert.equal(settled.animations, 0, "finished reels leave no animations");
	} finally {
		await context.close();
	}
});

browserTest("entrance waits for a visible tab and fades from zero", async () => {
	const { context, page } = await newPage();
	try {
		await page.addInitScript(() => {
			let hidden = true;
			Object.defineProperty(document, "hidden", {
				configurable: true,
				get: () => hidden,
			});
			Object.defineProperty(document, "visibilityState", {
				configurable: true,
				get: () => (hidden ? "hidden" : "visible"),
			});
			window.__showPage = () => {
				if (!hidden) return;
				hidden = false;
				document.dispatchEvent(new Event("visibilitychange"));
			};
			window.__borderAlpha = (element) => {
				const match = /rgba?\(([^)]+)\)/.exec(
					getComputedStyle(element).borderTopColor,
				);
				if (!match) return 1;
				const parts = match[1].split(",").map(Number);
				return parts.length === 4 ? parts[3] : 1;
			};
		});
		await page.goto(`${baseURL}/`, { waitUntil: "load" });
		await sleep(250);
		const before = await page.evaluate(() => {
			const box = document.querySelector(".song-link");
			return {
				hidden: document.hidden,
				rolling: document.querySelectorAll(".title-slot.is-rolling").length,
				animations: box.getAnimations().length,
				alpha: window.__borderAlpha(box),
			};
		});
		assert.equal(before.hidden, true);
		assert.equal(before.rolling, 0, "no title roll starts in a hidden tab");
		assert.equal(before.animations, 0, "no song fade starts in a hidden tab");
		assert.ok(before.alpha < 0.05, "boxes stay hidden until the tab is visible");

		await page.evaluate(() => window.__showPage());
		const samples = await page.evaluate(
			() =>
				new Promise((resolve) => {
					const box = document.querySelector(".song-link");
					const out = [];
					const start = performance.now();
					const tick = () => {
						const animation = box.getAnimations()[0];
						out.push({
							t: performance.now() - start,
							alpha: window.__borderAlpha(box),
							state: animation?.playState ?? "none",
						});
						if (performance.now() - start < 1350) requestAnimationFrame(tick);
						else resolve(out);
					};
					requestAnimationFrame(tick);
				}),
		);
		const first = samples[0];
		assert.equal(first.state, "running", "the fade runs once visible");
		assert.ok(first.t < 100, "the first visible frame is sampled early");
		assert.ok(first.alpha < 0.25, "the fade starts at zero, not mid-timeline");
		assert.ok(
			samples.filter((sample) => sample.t < 150).every((sample) => sample.alpha === 0),
			"borders stay transparent during the initial delay",
		);
		assert.ok(
			samples.some((sample) => sample.alpha > 0.2 && sample.alpha < 0.9),
			"the fade has intermediate frames",
		);
		assert.ok(samples.at(-1).alpha > 0.95, "the fade finishes opaque");
		await page.waitForFunction(
			() => {
				const letter = document.querySelector('[data-letter="S"]');
				return Boolean(
					letter?.querySelector(".title-track")?.getAnimations().length,
				);
			},
			null,
			{ timeout: 4000 },
		);
	} finally {
		await context.close();
	}
});

browserTest("late visible tab after the intro fallback stays static", async () => {
	const { context, page } = await newPage();
	try {
		await page.addInitScript(() => {
			let hidden = true;
			Object.defineProperty(document, "hidden", {
				configurable: true,
				get: () => hidden,
			});
			Object.defineProperty(document, "visibilityState", {
				configurable: true,
				get: () => (hidden ? "hidden" : "visible"),
			});
			window.__showPage = () => {
				if (!hidden) return;
				hidden = false;
				document.dispatchEvent(new Event("visibilitychange"));
			};
		});
		await page.goto(`${baseURL}/`, { waitUntil: "load" });
		await sleep(1700);
		assert.equal(
			await page.evaluate(() =>
				document.documentElement.classList.contains("motion-pending"),
			),
			false,
			"the inline fallback has already settled the gate",
		);
		await page.evaluate(() => window.__showPage());
		await sleep(150);
		const after = await page.evaluate(() => ({
			rolling: document.querySelectorAll(".title-slot.is-rolling").length,
			sizer: [...document.querySelectorAll(".title-sizer")].map(
				(element) => getComputedStyle(element).visibility,
			),
			fades: [...document.querySelectorAll(".song-link")].map(
				(box) => box.getAnimations().length,
			),
		}));
		assert.equal(after.rolling, 0, "a fallback-settled title does not start rolling");
		assert.ok(
			after.sizer.length > 0 && after.sizer.every((value) => value === "visible"),
			"the static title stays visible",
		);
		assert.ok(
			after.fades.length > 0 && after.fades.every((count) => count === 0),
			"no late fade starts",
		);
	} finally {
		await context.close();
	}
});

browserTest("modified clicks are left to the browser", async () => {
	const { context, page } = await newPage();
	try {
		let htmxRequests = 0;
		page.on("request", (request) => {
			if (request.headers()["hx-request"] === "true") htmxRequests++;
		});
		await openHome(page);
		const defaultPrevented = await page.evaluate(() => {
			const link = document.querySelector(".song-link");
			const event = new MouseEvent("click", {
				bubbles: true,
				cancelable: true,
				ctrlKey: true,
				button: 0,
			});
			link.dispatchEvent(event);
			return event.defaultPrevented;
		});
		await sleep(100);
		assert.equal(defaultPrevented, false);
		assert.equal(htmxRequests, 0);
	} finally {
		await context.close();
	}
});
