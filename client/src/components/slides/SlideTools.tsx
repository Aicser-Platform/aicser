'use client';

import { AlignHorizontalSpaceAround, Group, Link2, SlidersHorizontal, Wand2, Clapperboard } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Slider } from '@/components/aicser-ui/slider';
import { Switch } from '@/components/aicser-ui/switch';
import { ColorPicker } from '@/components/office/Toolbar';
import {
  ANIMATIONS,
  ANIMATION_LABELS,
  TRANSITIONS,
  TRANSITION_LABELS,
  alignBoxes,
  connectElements,
  distributeBoxes,
  newId,
  type Slide,
  type SlideElement,
  type Theme,
} from '@/lib/slides/model';
import { UiText, useUiText } from '@/lib/i18n/uiText';

type Patch = (e: SlideElement) => SlideElement | null;

/**
 * Arrange (align, distribute, group, connect), Format (gradient, outline, dash, shadow,
 * transparency, connector style), Animate (entrance effects and their order) and the slide's
 * Transition — acting on the whole selection, one undo step each.
 */
export function SlideTools({
  slide,
  selected,
  theme,
  onUpdate,
  onSlide,
  onAdd,
  part,
}: Readonly<{
  /** The selected things' own tools, or the slide's. */
  part: 'selection' | 'slide';
  slide: Slide;
  selected: SlideElement[];
  theme: Theme;
  onUpdate: (fn: Patch, merge?: string) => void;
  onSlide: (fn: (s: Slide) => Slide, merge?: string) => void;
  onAdd: (els: SlideElement[]) => void;
}>) {
  const uiText = useUiText();
  const boxes = selected.filter((e) => e.kind !== 'connector');
  const connectors = selected.filter((e) => e.kind === 'connector');
  const one = selected[0];
  const placed = (fn: (b: SlideElement[]) => SlideElement[]) => {
    const moved = new Map(fn(boxes).map((b) => [b.id, b]));
    onUpdate((e) => moved.get(e.id) ?? null);
  };
  const nextOrder = Math.max(-1, ...slide.elements.map((e) => e.animation?.order ?? -1)) + 1;

  if (part === 'slide') {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" aria-label={uiText("Transition")} data-find="Section|Hide slide">
            <UiText s="Transition" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuRadioGroup
            value={slide.transition?.effect ?? 'none'}
            onValueChange={(v) => onSlide((s) => ({ ...s, transition: { effect: v as (typeof TRANSITIONS)[number], durationMs: s.transition?.durationMs ?? 600 } }))}
          >
            {TRANSITIONS.map((t) => (
              <DropdownMenuRadioItem key={t} value={t}>
                {TRANSITION_LABELS[t]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onSlide((s) => ({ ...s, hidden: !s.hidden }))}>
            {slide.hidden ? 'Show this slide in the slide show' : 'Hide this slide in the slide show'}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              const name = window.prompt('Section name (empty to remove the section)', slide.section ?? '');
              if (name !== null) onSlide((s) => ({ ...s, section: name.trim() || null }));
            }}
          >
            {slide.section ? `Rename section “${slide.section}”…` : 'Start a section here…'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" disabled={!selected.length} aria-label={uiText("Arrange")} data-find="Align objects|Distribute|Group|Ungroup|Connect with an arrow">
            <AlignHorizontalSpaceAround /> <UiText s="Arrange" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel><UiText s="Align" /></DropdownMenuLabel>
          {(['left', 'center', 'right', 'top', 'middle', 'bottom'] as const).map((how) => (
            <DropdownMenuItem key={how} disabled={boxes.length < 2} onSelect={() => placed((b) => alignBoxes(b, how))}>
              <UiText s="Align" /> {how}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={boxes.length < 3} onSelect={() => placed((b) => distributeBoxes(b, 'x'))}>
            <UiText s="Distribute horizontally" />
          </DropdownMenuItem>
          <DropdownMenuItem disabled={boxes.length < 3} onSelect={() => placed((b) => distributeBoxes(b, 'y'))}>
            <UiText s="Distribute vertically" />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={selected.length < 2}
            onSelect={() => {
              const group = newId();
              onUpdate((e) => ({ ...e, group }));
            }}
          >
            <Group /> <UiText s="Group" /> <span className="ml-auto text-xs text-muted-foreground">⌘G</span>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!selected.some((e) => e.group)} onSelect={() => onUpdate((e) => ({ ...e, group: null }))}>
            <UiText s="Ungroup" /> <span className="ml-auto text-xs text-muted-foreground">⇧⌘G</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={boxes.length !== 2}
            onSelect={() => onAdd([connectElements(boxes[0]!, boxes[1]!, { stroke: theme.text })])}
          >
            <Link2 /> <UiText s="Connect with an arrow" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Popover>
        <PopoverTrigger asChild>
          <Button size="sm" variant="ghost" disabled={!selected.length} aria-label={uiText("Effects")} data-find="Gradient|Line width|Line style|Shadow|Transparency">
            <SlidersHorizontal /> <UiText s="Effects" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72">
          {one ? (
            <div className="flex flex-col gap-3 text-sm">
              {boxes.length ? (
                <div className="flex items-center justify-between gap-2">
                  <span><UiText s="Gradient to" /></span>
                  <ColorPicker
                    label={uiText("Gradient end colour")}
                    icon={<Wand2 />}
                    value={one.gradient}
                    onPick={(c) => onUpdate((e) => (e.kind === 'connector' ? null : { ...e, gradient: c, fill: e.fill ?? theme.accent }))}
                  />
                </div>
              ) : null}
              {one.gradient ? (
                <label className="flex flex-col gap-1">
                  <span><UiText s="Gradient direction ·" /> {one.gradientAngle}°</span>
                  <Slider min={0} max={359} step={15} value={[one.gradientAngle]} onValueChange={([v]) => onUpdate((e) => ({ ...e, gradientAngle: v ?? 90 }), 'gradient-angle')} />
                </label>
              ) : null}
              <label className="flex flex-col gap-1">
                <span><UiText s="Line width ·" /> {one.strokeWidth}px</span>
                <Slider
                  min={0}
                  max={12}
                  step={0.5}
                  value={[one.strokeWidth]}
                  onValueChange={([v]) => onUpdate((e) => ({ ...e, strokeWidth: v ?? 0, stroke: e.stroke ?? (v ? theme.text : null) }), 'stroke-width')}
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span><UiText s="Line style" /></span>
                <NativeSelect size="sm" value={one.dash} onChange={(ev) => onUpdate((e) => ({ ...e, dash: ev.target.value as SlideElement['dash'] }))}>
                  <NativeSelectOption value="solid"><UiText s="Solid" /></NativeSelectOption>
                  <NativeSelectOption value="dash"><UiText s="Dashed" /></NativeSelectOption>
                  <NativeSelectOption value="dot"><UiText s="Dotted" /></NativeSelectOption>
                </NativeSelect>
              </label>
              <label className="flex items-center justify-between gap-2">
                <span><UiText s="Shadow" /></span>
                <Switch checked={one.shadow} onCheckedChange={(v) => onUpdate((e) => ({ ...e, shadow: v }))} aria-label={uiText("Shadow")} />
              </label>
              <label className="flex flex-col gap-1">
                <span><UiText s="Transparency ·" /> {Math.round((1 - one.opacity) * 100)}%</span>
                <Slider min={0} max={90} step={5} value={[Math.round((1 - one.opacity) * 100)]} onValueChange={([v]) => onUpdate((e) => ({ ...e, opacity: 1 - (v ?? 0) / 100 }), 'opacity')} />
              </label>
              {connectors.length ? (
                <>
                  <label className="flex items-center justify-between gap-2">
                    <span><UiText s="Connector" /></span>
                    <NativeSelect
                      size="sm"
                      value={connectors[0]!.routing}
                      onChange={(ev) => onUpdate((e) => (e.kind === 'connector' ? { ...e, routing: ev.target.value as SlideElement['routing'] } : null))}
                    >
                      <NativeSelectOption value="elbow"><UiText s="Elbow" /></NativeSelectOption>
                      <NativeSelectOption value="straight"><UiText s="Straight" /></NativeSelectOption>
                    </NativeSelect>
                  </label>
                  <label className="flex items-center justify-between gap-2">
                    <span><UiText s="Arrow at the start" /></span>
                    <Switch checked={connectors[0]!.arrowStart} onCheckedChange={(v) => onUpdate((e) => (e.kind === 'connector' ? { ...e, arrowStart: v } : null))} aria-label={uiText("Arrow at the start")} />
                  </label>
                  <label className="flex items-center justify-between gap-2">
                    <span><UiText s="Arrow at the end" /></span>
                    <Switch checked={connectors[0]!.arrowEnd} onCheckedChange={(v) => onUpdate((e) => (e.kind === 'connector' ? { ...e, arrowEnd: v } : null))} aria-label={uiText("Arrow at the end")} />
                  </label>
                </>
              ) : null}
            </div>
          ) : null}
        </PopoverContent>
      </Popover>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost" disabled={!selected.length} aria-label={uiText("Animate")}>
            <Clapperboard /> <UiText s="Animate" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel><UiText s="Entrance" /></DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={one?.animation?.effect ?? 'none'}
            onValueChange={(v) =>
              onUpdate((e) =>
                v === 'none'
                  ? { ...e, animation: null }
                  : {
                      ...e,
                      animation: {
                        effect: v as (typeof ANIMATIONS)[number],
                        start: e.animation?.start ?? 'click',
                        order: e.animation?.order ?? nextOrder,
                        durationMs: e.animation?.durationMs ?? 500,
                        byParagraph: e.animation?.byParagraph ?? false,
                      },
                    }
              )
            }
          >
            <DropdownMenuRadioItem value="none"><UiText s="None" /></DropdownMenuRadioItem>
            {ANIMATIONS.map((a) => (
              <DropdownMenuRadioItem key={a} value={a}>
                {ANIMATION_LABELS[a]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {one?.animation ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel><UiText s="Start" /></DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={one.animation.start}
                onValueChange={(v) => onUpdate((e) => (e.animation ? { ...e, animation: { ...e.animation, start: v as 'click' | 'after' | 'with' } } : null))}
              >
                <DropdownMenuRadioItem value="click"><UiText s="On click" /></DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="after"><UiText s="After the previous" /></DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="with"><UiText s="With the previous" /></DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onUpdate((e) => (e.animation ? { ...e, animation: { ...e.animation, order: Math.max(0, e.animation.order - 1.5) } } : null))}>
                <UiText s="Play earlier" />
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onUpdate((e) => (e.animation ? { ...e, animation: { ...e.animation, order: e.animation.order + 1.5 } } : null))}>
                <UiText s="Play later" />
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
