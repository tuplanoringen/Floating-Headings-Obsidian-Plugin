import { MarkdownView, setIcon } from "obsidian";
import { HeadingInfo } from "./types";
import { HeadingFinder, NavigationHelper, DOMHelper } from "./UIUtilities";
import type FloatingHeadingsPlugin from "../main";

export class FloatingHeadingsUIManager {
	private plugin: FloatingHeadingsPlugin;
	private containerElement: HTMLElement | null = null;
	private collapsedSidebar: HTMLElement | null = null;
	private expandedPanel: HTMLElement | null = null;
	private isHovered: boolean = false;
	private isExpanded: boolean = false;
	private hoverTimeout: number | null = null;
	private isLocked: boolean = false;

	private expandedItemHeight: number = 0;
	private expandedPadding: number = 0;

	private filterInput: HTMLInputElement | null = null;
	private filterContainer: HTMLElement | null = null;
	private filterQuery: string = "";
	private filteredHeadings: HeadingInfo[] = [];
	private isFiltering: boolean = false;

	private collapsedHeadings: Set<string> = new Set();

	private lastRenderedExpandedHeadings: HeadingInfo[] = [];
	private currentSettingsClasses: string[] = [];
	private positionFrame: number | null = null;
	/** While a jump settles, keep the clicked heading marked (see handleHeadingClick). */
	private jumpSettleTimeout: number | null = null;
	private static readonly JUMP_SETTLE_MS = 400;

	constructor(plugin: FloatingHeadingsPlugin) {
		this.plugin = plugin;
	}

	mount(parentElement: HTMLElement) {
		this.cleanup();

		this.containerElement = this.createContainer();
		this.collapsedSidebar = this.createCollapsedSidebar();
		this.expandedPanel = this.createExpandedPanel();

		this.containerElement.appendChild(this.collapsedSidebar);
		this.containerElement.appendChild(this.expandedPanel);
		parentElement.appendChild(this.containerElement);

		this.loadCollapsedState();
		this.applySettingsClasses();
		this.calculateDimensionsFromStyles();
		this.updateCollapsedView();
	}

	private calculateDimensionsFromStyles() {
		if (!this.containerElement) return;

		const styles = getComputedStyle(this.containerElement);
		const size22 = parseFloat(styles.getPropertyValue("--size-2-2")) || 4;
		const size42 = parseFloat(styles.getPropertyValue("--size-4-2")) || 8;
		const fontSize =
			parseFloat(styles.getPropertyValue("--font-ui-smaller")) || 12;
		const lineHeight =
			parseFloat(styles.getPropertyValue("--line-height-tight")) || 1.3;

		this.expandedItemHeight = size22 * 2 + fontSize * lineHeight;
		this.expandedPadding = size42 * 2;
	}

	private applySettingsClasses(): void {
		if (!this.containerElement) return;

		const settings = this.plugin.settings;

		this.currentSettingsClasses.forEach((className) => {
			this.containerElement?.removeClass(className);
		});
		this.currentSettingsClasses = [];

		const newClasses: string[] = [
			`fh-vpos-${settings.verticalPosition}`,
			`fh-max-height-${settings.panelMaxHeight}`,
			`fh-panel-width-${settings.panelWidth}`,
			`fh-collapsed-width-${settings.collapsedWidth}`,
			`fh-line-thickness-${settings.lineThickness}`,
			`fh-anim-${settings.animationDuration}`,
		];

		newClasses.forEach((className) => {
			this.containerElement?.addClass(className);
		});

		this.currentSettingsClasses = newClasses;
	}

	private createContainer(): HTMLElement {
		const container = DOMHelper.createDiv("floating-headings-container");

		if (this.plugin.settings.sidebarPosition === "left") {
			container.addClass("position-left");
		}

		return container;
	}

	private createCollapsedSidebar(): HTMLElement {
		const sidebar = DOMHelper.createDiv("floating-headings-collapsed");

		DOMHelper.addEventListeners(sidebar, {
			mouseenter: () => this.onMouseEnter(),
			mouseleave: () => this.onMouseLeave(),
		});

		return sidebar;
	}

	private createExpandedPanel(): HTMLElement {
		const panel = DOMHelper.createDiv("floating-headings-expanded");

		DOMHelper.addEventListeners(panel, {
			mouseenter: () => this.onMouseEnter(),
			mouseleave: () => this.onMouseLeave(),
			// The panel is mounted inside the editor; a click bubbling up to it
			// makes Obsidian clear the jump flash immediately.
			mousedown: (e) => e.stopPropagation(),
			click: (e) => e.stopPropagation(),
		});

		if (this.plugin.settings.enableFilter) {
			const filterContainer = this.createFilterContainer();
			panel.appendChild(filterContainer);
		}

		return panel;
	}

	private onMouseEnter() {
		if (this.isLocked) return;

		this.isHovered = true;

		if (this.hoverTimeout) {
			clearTimeout(this.hoverTimeout);
			this.hoverTimeout = null;
		}

		this.showExpandedPanel();
	}

	private onMouseLeave() {
		if (this.isLocked) return;

		this.hoverTimeout = window.setTimeout(() => {
			this.isHovered = false;
			this.hideExpandedPanel();
		}, 50);
	}

	private showExpandedPanel() {
		if (!this.expandedPanel || !this.collapsedSidebar) return;

		const wasExpanded = this.isExpanded;

		this.collapsedSidebar.addClass("hovered");
		this.expandedPanel.addClass("visible");
		this.isExpanded = true;

		if (!wasExpanded) {
			this.lastRenderedExpandedHeadings = [];
			this.updateExpandedView();
			this.updateActiveHeading();
			this.applyScrollPosition();
		}
	}

	private hideExpandedPanel() {
		if (!this.expandedPanel || !this.collapsedSidebar) return;

		if (
			this.containerElement &&
			this.containerElement.hasClass("no-transition")
		) {
			this.containerElement.removeClass("no-transition");
		}

		this.collapsedSidebar.removeClass("hovered");
		this.expandedPanel.removeClass("visible");
		this.isExpanded = false;

		if (this.filterInput) {
			this.filterInput.blur();
		}

		this.clearFilter();
	}

	private applyScrollPosition() {
		if (!this.expandedPanel) return;

		const settings = this.plugin.settings;

		switch (settings.panelScrollPosition) {
			case "top":
				this.expandedPanel.scrollTop = 0;
				break;
			case "previous":
				break;
			case "closest":
				this.scrollToClosestHeader();
				break;
		}
	}

	private scrollToClosestHeader() {
		if (!this.expandedPanel) return;

		const markdownView = this.plugin.getActiveMarkdownView();
		if (!markdownView) return;

		const headings = this.plugin.getCurrentHeadings();
		if (headings.length === 0) return;

		const currentIndex = this.findCurrentHeading(markdownView, headings);
		if (currentIndex === null) return;

		const targetItem = this.expandedPanel.querySelector<HTMLElement>(
			`.floating-heading-item[data-index="${currentIndex}"]`,
		);

		if (targetItem && targetItem.offsetHeight > 0) {
			const panelHeight = this.expandedPanel.clientHeight;
			const itemHeight = targetItem.offsetHeight;
			const itemTop = targetItem.offsetTop;

			const scrollPosition = itemTop - panelHeight / 2 + itemHeight / 2;
			this.expandedPanel.scrollTop = Math.max(0, scrollPosition);
		}
	}

	updateCollapsedView() {
		if (!this.collapsedSidebar || !this.containerElement) return;

		const entries = this.getCollapsedEntries(
			this.plugin.getCurrentHeadings(),
		);
		this.collapsedSidebar.empty();

		if (entries.length === 0) {
			this.collapsedSidebar.addClass("hidden");
			return;
		}

		this.collapsedSidebar.removeClass("hidden");

		const dynamicLevels = this.calculateDynamicLevels(
			entries.map((entry) => entry.heading),
		);
		entries.forEach((entry, i) => {
			this.collapsedSidebar!.appendChild(
				this.createHeadingLine(entry.index, dynamicLevels[i]),
			);
		});

		this.updateActiveHeading();
	}

	/**
	 * Headings drawn in the collapsed sidebar: those no deeper than
	 * `collapsedMaxLevel`. If the note has none that shallow, fall back to its
	 * shallowest level so the sidebar is never empty when headings exist.
	 */
	private getCollapsedEntries(
		headings: HeadingInfo[],
	): { heading: HeadingInfo; index: number }[] {
		if (headings.length === 0) return [];

		const shallowest = Math.min(...headings.map((h) => h.level));
		const limit = Math.max(
			this.plugin.settings.collapsedMaxLevel,
			shallowest,
		);

		return headings
			.map((heading, index) => ({ heading, index }))
			.filter((entry) => entry.heading.level <= limit);
	}

	private areHeadingsEqual(
		headings1: HeadingInfo[],
		headings2: HeadingInfo[],
	): boolean {
		if (headings1.length !== headings2.length) return false;
		for (let i = 0; i < headings1.length; i++) {
			const h1 = headings1[i],
				h2 = headings2[i];
			if (
				h1.text !== h2.text ||
				h1.level !== h2.level ||
				h1.line !== h2.line
			)
				return false;
		}
		return true;
	}

	updateExpandedView() {
		if (!this.expandedPanel) return;

		const allHeadings = this.plugin.getCurrentHeadings();
		const headingsToShow =
			this.plugin.settings.enableFilter &&
			this.filterQuery &&
			this.isFiltering
				? this.filteredHeadings
				: allHeadings;

		if (
			this.isExpanded &&
			!this.isFiltering &&
			this.lastRenderedExpandedHeadings.length > 0 &&
			this.areHeadingsEqual(
				this.lastRenderedExpandedHeadings,
				headingsToShow,
			)
		) {
			this.updateActiveHeading();
			return;
		}

		this.expandedPanel
			.querySelectorAll(".floating-heading-item")
			.forEach((item) => item.remove());

		const dynamicLevels = this.calculateDynamicLevels(headingsToShow);
		const headingIndexMap = new Map<string, number>();
		allHeadings.forEach((h, idx) =>
			headingIndexMap.set(`${h.text}_${h.line}_${h.level}`, idx),
		);

		const fragment = document.createDocumentFragment();
		headingsToShow.forEach((heading, index) => {
			const originalIndex =
				headingIndexMap.get(
					`${heading.text}_${heading.line}_${heading.level}`,
				) ?? index;
			const hasChildren = this.doesHeadingHaveChildren(
				headingsToShow,
				index,
				dynamicLevels,
			);
			fragment.appendChild(
				this.createExpandedHeadingItem(
					heading,
					originalIndex,
					dynamicLevels[index],
					hasChildren,
				),
			);
		});

		this.expandedPanel.appendChild(fragment);
		this.applyInitialCollapsedStates();
		this.updateActiveHeading();
		this.lastRenderedExpandedHeadings = [...headingsToShow];
	}

	private calculateDynamicLevels(headings: HeadingInfo[]): number[] {
		if (headings.length === 0) return [];

		const uniqueLevels = Array.from(
			new Set(headings.map((h) => h.level)),
		).sort((a, b) => a - b);

		const levelMapping = new Map<number, number>();
		uniqueLevels.forEach((originalLevel, index) => {
			levelMapping.set(originalLevel, index + 1);
		});

		return headings.map((heading) => levelMapping.get(heading.level) || 1);
	}

	private doesHeadingHaveChildren(
		headings: HeadingInfo[],
		currentIndex: number,
		dynamicLevels: number[],
	): boolean {
		const currentLevel = dynamicLevels[currentIndex];
		for (let i = currentIndex + 1; i < headings.length; i++) {
			const nextLevel = dynamicLevels[i];
			if (nextLevel <= currentLevel) return false;
			if (nextLevel > currentLevel) return true;
		}
		return false;
	}

	private applyInitialCollapsedStates(): void {
		if (!this.expandedPanel) return;

		const items = this.expandedPanel.querySelectorAll(
			".floating-heading-item",
		);

		items.forEach((el) => {
			const item = el as HTMLElement;
			const isCollapsed = item.classList.contains("collapsed");
			if (isCollapsed) {
				const parentLevel = parseInt(item.dataset.level || "0");
				let currentElement =
					item.nextElementSibling as HTMLElement | null;

				while (
					currentElement &&
					currentElement.classList.contains("floating-heading-item")
				) {
					const currentLevel = parseInt(
						currentElement.dataset.level || "0",
					);
					if (currentLevel <= parentLevel) {
						break;
					}
					currentElement.addClass("collapsed-hidden");
					currentElement =
						currentElement.nextElementSibling as HTMLElement | null;
				}
			}
		});
	}

	private getHeadingId(heading: HeadingInfo, index: number): string {
		return `${heading.text}-${heading.line}-${heading.level}-${index}`;
	}

	private handleCollapseToggle(
		event: MouseEvent,
		heading: HeadingInfo,
		index: number,
	): void {
		event.stopPropagation();

		const iconElement = event.currentTarget as HTMLElement;
		const headingItem = iconElement.closest(
			".floating-heading-item",
		) as HTMLElement;
		if (!headingItem) return;

		const parentLevel: number = parseInt(headingItem.dataset.level || "0");
		const isCollapsing = !headingItem.classList.contains("collapsed");

		headingItem.classList.toggle("collapsed");
		iconElement.classList.toggle("collapsed");

		const headingId = this.getHeadingId(heading, index);
		if (isCollapsing) {
			this.collapsedHeadings.add(headingId);
		} else {
			this.collapsedHeadings.delete(headingId);
		}
		this.saveCollapsedState();

		const elementsToProcess: HTMLElement[] = [];
		let currentElement: HTMLElement | null =
			headingItem.nextElementSibling as HTMLElement | null;

		while (
			currentElement &&
			currentElement.classList.contains("floating-heading-item")
		) {
			const currentLevel: number = parseInt(
				currentElement.dataset.level || "0",
			);
			if (currentLevel <= parentLevel) {
				break;
			}
			elementsToProcess.push(currentElement);
			currentElement =
				currentElement.nextElementSibling as HTMLElement | null;
		}

		requestAnimationFrame(() => {
			let visibilityDepthLimit = isCollapsing ? -1 : parentLevel + 1;

			elementsToProcess.forEach((el) => {
				const currentLevel = parseInt(el.dataset.level || "0");

				if (isCollapsing) {
					el.addClass("collapsed-hidden");
				} else {
					if (currentLevel <= visibilityDepthLimit) {
						el.removeClass("collapsed-hidden");
						visibilityDepthLimit = el.classList.contains(
							"collapsed",
						)
							? currentLevel
							: currentLevel + 1;
					} else {
						el.addClass("collapsed-hidden");
					}
				}
			});
		});
	}

	private createExpandedHeadingItem(
		heading: HeadingInfo,
		index: number,
		dynamicLevel: number,
		hasChildren: boolean,
	): HTMLElement {
		const item = DOMHelper.createDiv("floating-heading-item");

		DOMHelper.setElementAttributes(item, {
			"data-level": dynamicLevel.toString(),
			"data-index": index.toString(),
			title: heading.text,
		});

		const content = DOMHelper.createDiv("floating-heading-content");

		if (hasChildren) {
			item.addClass("has-collapse-icon");

			const collapseIcon = DOMHelper.createDiv(
				"floating-heading-collapse-icon",
			);
			const headingId = this.getHeadingId(heading, index);
			const isCollapsed = this.collapsedHeadings.has(headingId);

			if (isCollapsed) {
				collapseIcon.addClass("collapsed");
				item.addClass("collapsed");
			}

			setIcon(collapseIcon, "chevron-down");

			DOMHelper.addEventListeners(collapseIcon, {
				click: (e) => {
					e.stopPropagation();
					this.handleCollapseToggle(e as MouseEvent, heading, index);
				},
			});

			content.appendChild(collapseIcon);
		}

		const textSpan = document.createElement("span");
		textSpan.className = "floating-heading-text";
		textSpan.textContent = heading.text;
		content.appendChild(textSpan);

		item.appendChild(content);

		DOMHelper.addEventListeners(item, {
			click: () => {
				void this.handleHeadingClick(heading, index);
			},
		});

		return item;
	}

	private createHeadingLine(index: number, dynamicLevel: number): HTMLElement {
		const line = DOMHelper.createDiv("floating-heading-line");

		DOMHelper.setElementAttributes(line, {
			"data-level": dynamicLevel.toString(),
			"data-index": index.toString(),
		});

		return line;
	}

	private handleHeadingClick(heading: HeadingInfo, index: number): void {
		const markdownView = this.plugin.getActiveMarkdownView();
		if (!markdownView) return;

		NavigationHelper.scrollToHeading(markdownView, heading);
		this.markActiveHeading(index);

		// The jump scrolls in steps (Obsidian, then our top alignment); ignore
		// the intermediate positions and recompute once it has settled.
		if (this.jumpSettleTimeout !== null) {
			window.clearTimeout(this.jumpSettleTimeout);
		}
		this.jumpSettleTimeout = window.setTimeout(() => {
			this.jumpSettleTimeout = null;
			this.updateActiveHeading();
		}, FloatingHeadingsUIManager.JUMP_SETTLE_MS);

		if (this.plugin.settings.hidePanelOnNavigation) {
			this.hideExpandedPanel();
		}
	}

	/**
	 * Called on scroll; recomputes the current heading at most once per
	 * animation frame.
	 */
	onPositionChange(target: EventTarget | null) {
		const markdownView = this.plugin.getActiveMarkdownView();
		if (!markdownView || !this.containerElement) return;

		const source =
			target instanceof Node ? target : activeDocument.activeElement;
		if (!source || !markdownView.containerEl.contains(source)) return;
		if (this.containerElement.contains(source)) return;

		if (this.jumpSettleTimeout !== null) return;
		if (this.positionFrame !== null) return;
		this.positionFrame = window.requestAnimationFrame(() => {
			this.positionFrame = null;
			this.updateActiveHeading();
		});
	}

	private updateActiveHeading() {
		const markdownView = this.plugin.getActiveMarkdownView();
		const headings = this.plugin.getCurrentHeadings();

		const currentIndex =
			markdownView && headings.length > 0
				? this.findCurrentHeading(markdownView, headings)
				: null;

		this.markActiveHeading(currentIndex);
	}

	/**
	 * Marks the current heading: exactly in the expanded panel, and by its
	 * representative line (itself, or the nearest preceding heading shown in
	 * the sidebar) in the collapsed sidebar.
	 */
	private markActiveHeading(currentIndex: number | null) {
		if (this.expandedPanel) {
			this.expandedPanel
				.querySelectorAll(".floating-heading-item.active")
				.forEach((item) => item.removeClass("active"));

			if (currentIndex !== null) {
				this.expandedPanel
					.querySelector(
						`.floating-heading-item[data-index="${currentIndex}"]`,
					)
					?.addClass("active");
			}
		}

		if (this.collapsedSidebar) {
			const lines = Array.from(
				this.collapsedSidebar.querySelectorAll<HTMLElement>(
					".floating-heading-line",
				),
			);

			let representative: HTMLElement | null = null;
			if (currentIndex !== null) {
				for (const line of lines) {
					if (parseInt(line.dataset.index ?? "-1") > currentIndex) break;
					representative = line;
				}
			}

			lines.forEach((line) =>
				line.toggleClass("active", line === representative),
			);

			if (representative) {
				this.keepLineVisible(this.collapsedSidebar, representative);
			}
		}
	}

	private keepLineVisible(container: HTMLElement, line: HTMLElement) {
		if (container.scrollHeight <= container.clientHeight) return;

		const margin = 24;
		const top = line.offsetTop;
		const bottom = top + line.offsetHeight;

		if (top < container.scrollTop + margin) {
			container.scrollTop = Math.max(0, top - margin);
		} else if (bottom > container.scrollTop + container.clientHeight - margin) {
			container.scrollTop = bottom - container.clientHeight + margin;
		}
	}

	private findCurrentHeading(
		markdownView: MarkdownView,
		headings: HeadingInfo[],
	): number | null {
		return HeadingFinder.findCurrentHeading(
			markdownView,
			headings,
			this.plugin.isReadingMode(),
		);
	}

	togglePanelLock() {
		this.isLocked = !this.isLocked;

		if (this.isLocked) {
			if (!this.isExpanded) {
				this.showExpandedPanel();
			}
			if (this.hoverTimeout) {
				clearTimeout(this.hoverTimeout);
				this.hoverTimeout = null;
			}
		} else {
			if (!this.isHovered) {
				this.hideExpandedPanel();
			}
		}
	}

	private loadCollapsedState(): void {
		const saved = this.plugin.app.loadLocalStorage(
			"floating-headings-collapsed-state",
		);
		if (saved) {
			try {
				const collapsedArray = JSON.parse(saved);
				this.collapsedHeadings = new Set(collapsedArray);
			} catch (error) {
				console.warn("Failed to load collapsed headings state:", error);
				this.collapsedHeadings = new Set();
			}
		}
	}

	private saveCollapsedState(): void {
		try {
			const collapsedArray = Array.from(this.collapsedHeadings);
			this.plugin.app.saveLocalStorage(
				"floating-headings-collapsed-state",
				JSON.stringify(collapsedArray),
			);
		} catch (error) {
			console.warn("Failed to save collapsed headings state:", error);
		}
	}

	cleanup() {
		if (this.hoverTimeout) {
			clearTimeout(this.hoverTimeout);
			this.hoverTimeout = null;
		}

		if (this.positionFrame !== null) {
			window.cancelAnimationFrame(this.positionFrame);
			this.positionFrame = null;
		}

		if (this.jumpSettleTimeout !== null) {
			window.clearTimeout(this.jumpSettleTimeout);
			this.jumpSettleTimeout = null;
		}

		if (this.containerElement) {
			this.containerElement.remove();
		}

		this.containerElement = null;
		this.collapsedSidebar = null;
		this.expandedPanel = null;
		this.filterInput = null;
		this.filterContainer = null;
		this.filterQuery = "";
		this.filteredHeadings = [];
		this.collapsedHeadings.clear();
		this.lastRenderedExpandedHeadings = [];
	}
	refresh() {
		this.applySettingsClasses();
		this.updateContainerPosition();
		if (!this.containerElement?.parentElement) return;

		this.calculateDimensionsFromStyles();
		this.updateExpandedPanelStructure();
		this.updateCollapsedView();
		if (this.isExpanded) {
			this.updateExpandedView();
		}
	}

	private updateExpandedPanelStructure(): void {
		if (!this.expandedPanel) return;

		const hasFilter = !!this.expandedPanel.querySelector(
			".floating-headings-filter-container",
		);
		const shouldHaveFilter = this.plugin.settings.enableFilter;

		if (hasFilter && !shouldHaveFilter) {
			this.expandedPanel
				.querySelector(".floating-headings-filter-container")
				?.remove();
			this.filterInput = null;
			this.filterContainer = null;
			this.clearFilter();
		} else if (!hasFilter && shouldHaveFilter) {
			this.expandedPanel.insertBefore(
				this.createFilterContainer(),
				this.expandedPanel.firstChild,
			);
		}
	}

	private createFilterContainer(): HTMLElement {
		const container = DOMHelper.createDiv(
			"floating-headings-filter-container",
		);

		const inputBox = DOMHelper.createDiv(
			"floating-headings-filter-input-box",
		);

		const searchIcon = DOMHelper.createDiv(
			"floating-headings-filter-icon search-icon",
		);
		setIcon(searchIcon, "search");

		this.filterInput = document.createElement("input");
		this.filterInput.type = "text";
		this.filterInput.placeholder = "Filter headings...";
		this.filterInput.className = "floating-headings-filter-input";

		const clearIcon = DOMHelper.createDiv(
			"floating-headings-filter-icon clear-icon hidden",
		);
		setIcon(clearIcon, "x");

		DOMHelper.addEventListeners(this.filterInput, {
			input: (e) =>
				this.onFilterInput((e.target as HTMLInputElement).value),
			keydown: (e) => this.onFilterKeydown(e as KeyboardEvent),
		});

		DOMHelper.addEventListeners(clearIcon, {
			click: () => this.clearFilter(),
		});

		inputBox.appendChild(searchIcon);
		inputBox.appendChild(this.filterInput);
		inputBox.appendChild(clearIcon);
		container.appendChild(inputBox);

		this.filterContainer = container;
		return container;
	}

	private onFilterInput(value: string) {
		this.filterQuery = value.trim().toLowerCase();
		const clearIcon = this.filterContainer?.querySelector(".clear-icon");

		this.isFiltering = Boolean(this.filterQuery);

		if (this.filterQuery) {
			clearIcon?.removeClass("hidden");
		} else {
			clearIcon?.addClass("hidden");
		}

		this.applyFilter();
	}

	private onFilterKeydown(e: KeyboardEvent) {
		if (e.key === "Escape") {
			this.clearFilter();
		}
	}

	private applyFilter() {
		const allHeadings = this.plugin.getCurrentHeadings();

		if (!this.filterQuery) {
			this.filteredHeadings = [];
		} else {
			this.filteredHeadings = allHeadings.filter((heading) =>
				heading.text.toLowerCase().includes(this.filterQuery),
			);
		}

		if (this.isExpanded) {
			this.updateExpandedView();
		}
	}

	private clearFilter() {
		if (this.filterInput) {
			this.filterInput.value = "";
			this.filterQuery = "";
			this.filteredHeadings = [];
			this.isFiltering = false;

			const clearIcon =
				this.filterContainer?.querySelector(".clear-icon");
			clearIcon?.addClass("hidden");

			if (this.isExpanded) {
				this.applyFilter();
			}
		}
	}

	private updateContainerPosition() {
		if (!this.containerElement) return;

		const settings = this.plugin.settings;

		this.containerElement.classList.toggle(
			"position-left",
			settings.sidebarPosition === "left",
		);
	}
}
