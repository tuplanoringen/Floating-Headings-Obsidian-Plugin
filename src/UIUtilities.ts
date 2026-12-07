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

	/** Edit mode: the section containing the cursor. */
	static findCurrentHeadingInEditMode(
		markdownView: MarkdownView,
		headings: HeadingInfo[]
	): number | null {
		const editor = markdownView.editor;
		if (!editor || headings.length === 0) return null;

		return this.findHeadingAtOrBefore(headings, editor.getCursor().line);
	}

	/** Reading mode: the section containing the line at the top of the viewport. */
	static findCurrentHeadingInReadingMode(
		markdownView: MarkdownView,
		headings: HeadingInfo[]
	): number | null {
		if (headings.length === 0) return null;

		const scroll = markdownView.currentMode?.getScroll?.();
		if (typeof scroll !== "number" || isNaN(scroll)) return null;

		return this.findHeadingAtOrBefore(headings, Math.floor(scroll) + 1);
	}
}

export class NavigationHelper {
	/**
	 * Jump to the heading the same way the core Outline does: scrolls to the
	 * line and makes Obsidian flash it, in both edit and reading mode.
	 */
	static scrollToHeading(
		markdownView: MarkdownView,
		heading: HeadingInfo
	): void {
		if (!markdownView.file) return;

		markdownView.setEphemeralState({ line: heading.line });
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
