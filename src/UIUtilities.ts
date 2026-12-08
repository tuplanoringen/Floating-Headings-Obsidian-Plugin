import { MarkdownView } from "obsidian";
import { HeadingInfo } from "./types";

export class HeadingFinder {
	/**
	 * Index of the last heading at or before `line`, i.e. the heading of the
	 * section containing that line. Null when `line` is before the first heading.
	 */
	static findHeadingAtOrBefore(
		headings: HeadingInfo[],
		line: number
	): number | null {
		let result: number | null = null;
		let low = 0;
		let high = headings.length - 1;

		while (low <= high) {
			const mid = Math.floor((low + high) / 2);
			if (headings[mid].line <= line) {
				result = mid;
				low = mid + 1;
			} else {
				high = mid - 1;
			}
		}
		return result;
	}

	/** Reading position: this fraction of the viewport height from its top. */
	static readonly READING_POSITION_RATIO = 0.25;

	/**
	 * The section at the reading position (a quarter down the viewport), in
	 * both edit and reading mode. Null when that position is before the first
	 * heading.
	 */
	static findCurrentHeading(
		markdownView: MarkdownView,
		headings: HeadingInfo[],
		isReadingMode: boolean
	): number | null {
		if (headings.length === 0) return null;

		const line = isReadingMode
			? this.getReadingModeLine(markdownView)
			: this.getEditModeLine(markdownView);
		if (line === null) return null;

		return this.findHeadingAtOrBefore(headings, line);
	}

	/** Line at the reading position, from CodeMirror's layout. */
	private static getEditModeLine(markdownView: MarkdownView): number | null {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const cm = (markdownView.editor as any)?.cm;
		if (cm?.lineBlockAtHeight && cm.scrollDOM && cm.state) {
			const rect = cm.scrollDOM.getBoundingClientRect();
			const y =
				rect.top + rect.height * this.READING_POSITION_RATIO - cm.documentTop;
			const block = cm.lineBlockAtHeight(Math.max(0, y));
			return cm.state.doc.lineAt(block.from).number - 1;
		}
		return this.getTopLine(markdownView);
	}

	/**
	 * Line at the reading position, from the rendered sections of the reading
	 * view (a heading always starts its own section). Sections far off screen
	 * may be unrendered; the one at the reading position never is.
	 */
	private static getReadingModeLine(markdownView: MarkdownView): number | null {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const sections = (markdownView.previewMode as any)?.renderer?.sections;
		const viewEl = markdownView.containerEl.querySelector(
			".markdown-preview-view"
		);
		if (Array.isArray(sections) && viewEl) {
			const rect = viewEl.getBoundingClientRect();
			const y = rect.top + rect.height * this.READING_POSITION_RATIO;
			let line: number | null = null;

			for (const section of sections) {
				const el: HTMLElement | undefined = section?.el;
				if (!el || !el.isConnected) continue;
				const sectionRect = el.getBoundingClientRect();
				if (sectionRect.height === 0) continue;
				if (sectionRect.top > y) break;
				if (typeof section.start?.line === "number") {
					line = section.start.line;
				}
			}
			if (line !== null) return line;
		}
		return this.getTopLine(markdownView);
	}

	/** Fallback: the line at the top of the viewport. */
	private static getTopLine(markdownView: MarkdownView): number | null {
		const scroll = markdownView.currentMode?.getScroll?.();
		if (typeof scroll !== "number" || isNaN(scroll)) return null;
		return Math.floor(scroll) + 1;
	}
}

export class NavigationHelper {
	/** Class that makes the flash appear at full strength at once (see styles.css). */
	static readonly INSTANT_FLASH_CLASS = "fh-instant-flash";
	/** Longer than Obsidian's longest flash (3 s in reading mode) plus its fade-out. */
	private static readonly INSTANT_FLASH_MS = 3500;
	private static instantFlashTimers = new WeakMap<HTMLElement, number>();

	/**
	 * Jump to the heading the same way the core Outline does: scrolls to the
	 * line and makes Obsidian flash it, in both edit and reading mode.
	 */
	static scrollToHeading(
		markdownView: MarkdownView,
		heading: HeadingInfo
	): void {
		if (!markdownView.file) return;

		this.enableInstantFlash(markdownView.containerEl);
		markdownView.setEphemeralState({ line: heading.line });

		// In edit mode Obsidian centres the target line (in CodeMirror's next
		// measure frame); afterwards put it at the top as in reading mode, so
		// the current heading (read a quarter down the viewport) is the one
		// just jumped to.
		if (markdownView.getMode() === "source") {
			window.requestAnimationFrame(() =>
				window.requestAnimationFrame(() => {
					if (markdownView.getMode() === "source") {
						markdownView.currentMode.applyScroll(heading.line);
					}
				})
			);
		}
	}

	/** Scope the instant flash to this view, and only around our own jumps. */
	private static enableInstantFlash(viewEl: HTMLElement): void {
		const previous = this.instantFlashTimers.get(viewEl);
		if (previous !== undefined) window.clearTimeout(previous);

		viewEl.addClass(this.INSTANT_FLASH_CLASS);
		this.instantFlashTimers.set(
			viewEl,
			window.setTimeout(() => {
				viewEl.removeClass(this.INSTANT_FLASH_CLASS);
				this.instantFlashTimers.delete(viewEl);
			}, this.INSTANT_FLASH_MS)
		);
	}
}

export class DOMHelper {
	static createDiv(className: string): HTMLElement {
		return createDiv(className);
	}

	static setElementAttributes(
		element: HTMLElement,
		attributes: Record<string, string>
	): void {
		Object.entries(attributes).forEach(([key, value]) => {
			element.setAttribute(key, value);
		});
	}

	static addEventListeners(
		element: HTMLElement,
		events: Record<string, EventListener>
	): void {
		Object.entries(events).forEach(([event, listener]) => {
			element.addEventListener(event, listener);
		});
	}
}
