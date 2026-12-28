/* The panels around the bench: they snap to its sides and to each other, float above it, or have a window of their own.
   The arrangement is kept. Taken over from LiveBench (apps/desktop/src/renderer/shell/panel-layout.tsx). */
import { el } from '@livepatch/bench';
import { createDockview, type AnchoredBox, type DockviewApi, type DockviewGroupPanel, type IContentRenderer, type IDockviewPanel, type IHeaderActionsRenderer, type SerializedDockview } from 'dockview';
import { iconButton } from './parts.ts';
import { keep, recall } from './store.ts';

export interface Panel {
  id: string;
  title: string;
  /** Where it opens at first. A floating one is closed until it is asked for. */
  placement: 'centre' | 'left' | 'right' | 'floating';
  size: number;
  height?: number;
  minimum: number;
  /** Lives as long as the app, wherever the panel is. */
  element: HTMLElement;
  /** Its size has changed, or it came into view. */
  laid?(): void;
  /** What to write in when it is opened. */
  first?: HTMLElement;
}
/** Between neighbouring panels, in pixels. */
const GAP = 10;
const HEIGHT = 310;
const NARROWEST = 300;
const LOWEST = 200;
/** What stays free of the bench beside a floating panel. */
const BESIDE = 160;
type Node = SerializedDockview['grid']['root'];
type Box = { left: number; top: number; width: number; height: number };
const isObject = (value: unknown) => typeof value === 'object' && value !== null;

export class Dock {
  private readonly api: DockviewApi;
  private readonly stops: { dispose(): void }[] = [];
  private readonly gone = new AbortController();
  /** What is being dragged by its tab, or a whole group. */
  private dragged: IDockviewPanel | DockviewGroupPanel | null = null;
  private ready = false;

  /** `changed` is told whenever a panel may have opened, closed or moved after this, and `window` of each new window. */
  constructor(private readonly host: HTMLElement, private readonly panels: Panel[], private readonly changed: () => void, private readonly opened: (window: Window) => void) {
    this.api = createDockview(host, {
      theme: { name: 'livepatch', className: 'dockview-livepatch', gap: GAP },
      floatingGroupDragHandle: 'tabbar',
      floatingGroupBounds: 'boundedWithinViewport',
      popoutUrl: new URL('popout.html', location.href).href,
      createComponent: ({ name }) => this.content(name),
      createRightHeaderActionComponent: (group) => this.actions(group),
    });
    const { api } = this;
    this.stops.push(
      api.onDidAddPopoutGroup(({ window }) => this.opened(window)),
      api.onDidLayoutChange(() => {
        if (!this.ready) return;
        this.save();
        changed();
      }),
      api.onDidActivePanelChange(() => this.ready && changed()),
      api.onDidAddPanel(() => this.keepWide()),
    );
    let sides = this.sideWidths();
    // Dockview shares the room of a column that opens or closes among all others. It is the bench's instead.
    const settle = () => {
      const before = sides;
      queueMicrotask(() => {
        for (const [group] of this.sideWidths()) if (!before.has(group)) group.api.setSize({ width: Math.max(...group.panels.map(({ id }) => this.find(id).size)) });
        // Twice, because what one side gives back can land in the other side.
        for (const [group, width] of [...before, ...before]) if (api.groups.includes(group) && group.api.location.type === 'grid') group.api.setSize({ width });
        this.keepWide();
      });
    };
    this.stops.push(
      api.onDidLayoutChange(() => (sides = this.sideWidths())),
      api.onDidMovePanel(settle),
      api.onDidRemovePanel(settle),
    );
    if (!this.restore()) this.arrange();
    this.keepWide();
    this.bareCentre();
    this.ready = true;
    // Dockview takes panels back out of their windows while the page goes. Saved, that would forget the windows.
    addEventListener('beforeunload', () => (this.ready = false), { capture: true, signal: this.gone.signal });
    this.dragging();
  }
  close(): void {
    this.ready = false;
    this.gone.abort();
    for (const stop of this.stops) stop.dispose();
    this.api.dispose();
  }

  isShown(id: string): boolean {
    return this.api.getPanel(id)?.api.isVisible ?? false;
  }
  show(id: string): void {
    const open = this.api.getPanel(id);
    if (open) {
      open.api.setActive();
      if (open.api.location.type === 'popout') open.api.getWindow().focus();
    } else this.add(this.find(id));
    this.bareCentre();
    // Its content is there by the next frame.
    requestAnimationFrame(() => this.find(id).first?.focus());
  }
  /** Closes a panel that is in view, or opens it. */
  toggle(id: string): void {
    const open = this.api.getPanel(id);
    if (open?.api.isVisible) this.api.removePanel(open);
    else this.show(id);
  }
  /** Everything back to where it was at first. */
  reset(): void {
    for (const { window } of this.api.getPopouts()) window.close();
    this.api.clear();
    this.arrange();
    this.keepWide();
    this.bareCentre();
  }

  // ------------------------------------------------------------- the layout
  private find(id: string): Panel {
    return this.panels.find((p) => p.id === id)!;
  }
  private get centre(): Panel {
    return this.panels.find((p) => p.placement === 'centre')!;
  }
  private holdsCentre(group: DockviewGroupPanel): boolean {
    return group.panels.some(({ id }) => id === this.centre.id);
  }
  /** The bench needs no tab. */
  private bareCentre(): void {
    const group = this.api.getPanel(this.centre.id)?.group;
    if (group && !group.model.header.hidden) group.model.header.hidden = true;
  }
  private save(): void {
    const layout = this.api.toJSON();
    keep('layout', withGaps(layout));
    const boxes = { ...this.boxes() };
    for (const { data, position } of layout.floatingGroups ?? []) for (const id of data?.views ?? []) boxes[id] = position;
    keep('layout.floating', boxes);
    const windows = { ...this.windows() };
    for (const { data, position } of layout.popoutGroups ?? []) for (const id of data?.views ?? []) if (position) windows[id] = position;
    keep('layout.windows', windows);
  }
  private boxes = () => recall<Record<string, AnchoredBox>>('layout.floating', {}, isObject);
  private windows = () => recall<Record<string, Box>>('layout.windows', {}, isObject);
  private restore(): boolean {
    const saved = recall<SerializedDockview | null>('layout', null, isObject);
    if (!saved) return false;
    try {
      this.api.fromJSON(saved);
      const known = this.api.panels.every(({ id }) => this.panels.some((p) => p.id === id));
      if (known && this.api.getPanel(this.centre.id)) return true;
    } catch (error) {
      console.warn('The saved layout does not fit this version', error);
    }
    this.api.clear();
    return false;
  }
  private arrange(): void {
    for (const placement of ['centre', 'left', 'right'] as const) for (const p of this.panels) if (p.placement === placement) this.add(p);
  }
  private add(p: Panel): void {
    const { api, centre } = this;
    const base = { id: p.id, component: p.id, title: p.title };
    if (p.placement === 'floating') {
      const { width, height, ...position } = this.boxes()[p.id] ?? this.besideCentre(p);
      api.addPanel({ ...base, floating: { width, height, position } });
      return;
    }
    if (p === centre) {
      api.addPanel(base);
      return;
    }
    // Panels with the same place share a group as tabs.
    const neighbour = this.panels.find((q) => q !== p && q.placement === p.placement && api.getPanel(q.id)?.api.location.type === 'grid');
    if (neighbour) {
      api.addPanel({ ...base, position: { referencePanel: neighbour.id, direction: 'within' } });
      return;
    }
    // The room comes from the bench, not from the panels at the other side.
    const widths = api.groups.map((group) => ({ group, width: group.api.width }));
    api.addPanel({ ...base, initialWidth: p.size, position: { referencePanel: centre.id, direction: p.placement as 'left' | 'right' } });
    const added = api.getPanel(p.id)?.group;
    for (const { group, width } of widths) {
      const isCentre = this.holdsCentre(group);
      if (group.api.location.type === 'grid') group.api.setSize({ width: isCentre ? width - p.size : width });
      if (isCentre) added?.api.setSize({ width: p.size });
    }
  }
  /** At the right of the bench. In a small window it is narrower and lower, so that the middle of the bench stays in view. */
  private besideCentre(p: Panel): AnchoredBox {
    const box = this.centre.element.getBoundingClientRect();
    const all = this.host.getBoundingClientRect();
    return {
      top: box.top - all.top + 24,
      right: all.right - box.right + 16,
      width: Math.min(p.size, Math.max(NARROWEST, box.width - BESIDE)),
      height: Math.min(p.height ?? HEIGHT, Math.max(LOWEST, box.height - 48)),
    };
  }
  private sideWidths(): Map<DockviewGroupPanel, number> {
    return new Map(this.api.groups.filter((group) => group.api.location.type === 'grid' && !this.holdsCentre(group)).map((group) => [group, group.api.width]));
  }
  /** No panel can be made so narrow that its buttons and fields are cut off. */
  private keepWide(): void {
    for (const group of this.api.groups) {
      if (group.api.location.type === 'popout') continue;
      // The gap to the next panel is taken out of a panel's width.
      const minimumWidth = Math.max(100, ...group.panels.map(({ id }) => this.find(id)?.minimum ?? 0)) + GAP;
      if (group.minimumWidth !== minimumWidth) group.api.setConstraints({ minimumWidth });
      if (group.api.location.type === 'grid' && group.width < minimumWidth) group.api.setSize({ width: minimumWidth });
    }
  }

  // -------------------------------------------------------------- the pieces
  private content(name: string): IContentRenderer {
    const { element, laid } = this.find(name);
    return { element, init: () => {}, layout: () => laid?.(), onShow: () => laid?.() };
  }
  /** The button at the right of the tabs, for a window of its own and back. */
  private actions(group: DockviewGroupPanel): IHeaderActionsRenderer {
    const element = el('div', { className: 'pn-actions' });
    const show = () => {
      const isOut = group.api.location.type === 'popout';
      element.replaceChildren(
        isOut ? iconButton('back', 'Back into the main window', () => (group.api.getWindow() as Window).close()) : iconButton('out', 'In a window of its own, for another monitor', () => void this.popOut(group)),
      );
    };
    show();
    const stop = group.api.onDidLocationChange(show);
    return { element, init: show, dispose: () => stop.dispose() };
  }
  private async popOut(item: IDockviewPanel | DockviewGroupPanel): Promise<void> {
    const id = 'panels' in item ? item.activePanel?.id : item.id;
    const known = id ? this.windows()[id] : undefined;
    await this.api.addPopoutGroup(item, known ? { position: known } : {});
    this.changed();
  }

  // --------------------------------------------------------------- dragging
  /** Over the middle of the bench a dragged panel floats where it is let go, and outside of the app it gets a window. */
  private dragging(): void {
    const { api, gone } = this;
    const { signal } = gone;
    const landing = el('div', { className: 'pn-landing', hidden: true });
    const bench = this.centre.element;
    let off = { x: 40, y: 12 };
    let outside = false;
    let floats = false;
    const begin = (item: IDockviewPanel | DockviewGroupPanel, e: DragEvent | PointerEvent) => {
      this.dragged = item;
      outside = floats = false;
      const r = ('panels' in item ? item : item.group).element.getBoundingClientRect();
      off = { x: Math.min(120, Math.max(10, e.clientX - r.left)), y: 14 };
    };
    const end = () => {
      this.dragged = null;
      floats = false;
      landing.remove();
    };
    this.stops.push(
      api.onWillDragPanel(({ panel, nativeEvent }) => begin(panel, nativeEvent)),
      api.onWillDragGroup(({ group, nativeEvent }) => begin(group, nativeEvent)),
      api.onWillShowOverlay((e) => {
        if (e.kind !== 'content' || !e.group || !this.holdsCentre(e.group)) return;
        floats = e.position === 'center';
        if (floats) e.preventDefault();
        else landing.remove();
      }),
    );
    const boxAt = (e: DragEvent): Box => {
      const item = this.dragged!;
      const group = 'panels' in item ? item : item.group;
      const id = 'panels' in item ? item.activePanel?.id : item.id;
      const p = id ? this.find(id) : undefined;
      const all = this.host.getBoundingClientRect();
      const width = Math.min(p?.placement === 'floating' ? (p?.size ?? 300) : Math.max(p?.minimum ?? 0, Math.min(group.api.width, 460)), all.width - 40);
      const height = Math.min(p?.height ?? 480, all.height - 40);
      return { left: Math.max(0, Math.min(all.width - width, e.clientX - all.left - off.x)), top: Math.max(0, Math.min(all.height - 60, e.clientY - all.top - off.y)), width, height };
    };
    bench.addEventListener(
      'dragover',
      (e) => {
        if (!this.dragged || !floats) return;
        e.preventDefault();
        const box = boxAt(e);
        const [all, own] = [this.host.getBoundingClientRect(), bench.getBoundingClientRect()];
        Object.assign(landing.style, { left: `${box.left + all.left - own.left}px`, top: `${box.top + all.top - own.top}px`, width: `${box.width}px`, height: `${box.height}px` });
        landing.hidden = false;
        if (!landing.isConnected) bench.append(landing);
      },
      { signal },
    );
    bench.addEventListener('dragleave', (e) => bench.contains(e.relatedTarget as globalThis.Node | null) || landing.remove(), { signal });
    bench.addEventListener(
      'drop',
      (e) => {
        const item = this.dragged;
        if (!item || !floats) return;
        e.preventDefault();
        e.stopPropagation();
        const { left, top, width, height } = boxAt(e);
        end();
        api.addFloatingGroup(item, { x: left, y: top, width, height });
      },
      { signal },
    );
    document.addEventListener('dragleave', (e) => (outside ||= e.relatedTarget === null), { signal, capture: true });
    document.addEventListener('dragover', () => (outside = false), { signal, capture: true });
    document.addEventListener(
      'dragend',
      (e) => {
        const item = this.dragged;
        end();
        if (item && outside && (!e.dataTransfer || e.dataTransfer.dropEffect === 'none')) void this.popOut(item);
      },
      { signal, capture: true },
    );
  }
}

/** Dockview saves how much of a panel is visible, but reads it as if it included the panel's share of the gaps. */
function withGaps(layout: SerializedDockview): SerializedDockview {
  const widen = (node: Node): Node => {
    if (!Array.isArray(node.data)) return node;
    const visible = node.data.filter((child) => child.visible !== false).length;
    const share = visible > 0 ? (GAP * (visible - 1)) / visible : 0;
    const data = node.data.map(widen).map((child) => (child.visible === false || child.size === undefined ? child : { ...child, size: child.size + share }));
    return { ...node, data } as Node;
  };
  return { ...layout, grid: { ...layout.grid, root: widen(layout.grid.root) } };
}
