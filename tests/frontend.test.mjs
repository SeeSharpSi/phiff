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
// BASE_URL is set, the suite starts `go run .` on an ephemeral loopback port
// and stops it when the run finishes.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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

const freePort = () =>
	new Promise((resolve, reject) => {
		const probe = net.createServer();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const port = probe.address().port;
			probe.close(() => resolve(port));
		});
	});

before(async () => {
	if (!chromium) return;
	if (!baseURL) {
		const port = await freePort();
		baseURL = `http://127.0.0.1:${port}`;
		server = spawn("go", ["run", ".", "-addr", `127.0.0.1:${port}`], {
			cwd: repoRoot,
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
});

after(async () => {
	await browser?.close();
	if (server) {
		try {
			process.kill(-server.pid, "SIGTERM");
		} catch (error) {
			server.kill("SIGTERM");
		}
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

browserTest("history traversal restores once and one font click is one step", async () => {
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
		await page.locator('[data-font-action="increase"]').click();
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
		assert.equal(await fontStep(page), "0");
		await page.locator('[data-font-action="increase"]').click();
		await page.locator('[data-font-action="increase"]').click();
		assert.equal(await fontStep(page), "2");
		assert.equal(await page.locator("#song-lyrics").evaluate((element) => getComputedStyle(element).fontSize), "24px");
		await page.locator(".home-link").click();
		await page.waitForSelector(".song-list");
		await page.locator(".song-link").first().click();
		await page.waitForSelector(".song-page");
		assert.equal(await fontStep(page), "2");
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector(".song-page");
		assert.equal(await fontStep(page), "2");
		await page.evaluate(() => localStorage.clear());
		await page.reload({ waitUntil: "load" });
		await page.waitForSelector(".song-page");
		assert.equal(await fontStep(page), "0");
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
		await page.locator(".song-link").nth(1).click();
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
		assert.equal(await page.locator(".song-link").count(), 6);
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
		await page.locator(".song-link").nth(0).click();
		await page.locator(".song-link").nth(1).click();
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
