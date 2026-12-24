'use client';

/**
 * Ant Design control stand-ins for the data-source wizard and SQL editor.
 * Field values, upload file objects, and request bodies stay with the callers.
 * Class names such as ant-btn and ant-tabs stay so existing editor CSS still applies.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Braces, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, CircleHelp, Cloud, Code, Columns2,
  Copy, Database, Download, Eye, File, FileText, FlaskConical, Folder, Globe, History, Import, Inbox,
  Info, Lightbulb, LineChart, List, Loader2, Lock, MoreHorizontal, Network, Pencil, Plus, RefreshCw,
  Rocket, Save, Scissors, Search, Settings, ShieldCheck, Star, Table2, Trash2, TriangleAlert, Upload as UploadIcon,
  Waypoints, X, XCircle, Zap, type LucideIcon,
} from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/aicser-ui/accordion';
import { Alert as UiAlert } from '@/components/aicser-ui/alert';
import { Badge as UiBadge } from '@/components/aicser-ui/badge';
import { Button as UiButton } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Input as UiInput } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Popover as UiPopover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Progress as UiProgress } from '@/components/aicser-ui/progress';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch as UiSwitch } from '@/components/aicser-ui/switch';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Textarea } from '@/components/aicser-ui/textarea';
import { Tooltip as UiTooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { cn } from '@/lib/ui/utils';
import { UiText, useUiText } from '@/lib/i18n/uiText';

// Props stay open (antd-shaped callers pass many); the callbacks are typed so callers' handlers are too.
type Loose = Record<string, any>;
export type TextChangeEvent = { target: { value: string } };
export type TextInputProps = Loose & { onChange?: (e: TextChangeEvent) => void; onPressEnter?: (e: React.KeyboardEvent<HTMLInputElement>) => void; onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void };
export type SelectProps = Loose & { onChange?: (value: any, option?: any) => void; optionRender?: (option: any) => React.ReactNode };
export type RadioGroupProps = Loose & { onChange?: (e: { target: { value: any } }) => void };
export type SwitchProps = Loose & { onChange?: (checked: boolean) => void };
export type UploadChange = { file: any; fileList: any[] };
export type UploadProps = Loose & { onChange?: (info: UploadChange) => void; beforeUpload?: (file: any, fileList?: any[]) => any };
export type TabsProps = Loose & {
  onChange?: (key: string) => void;
  onEdit?: (targetKey: any, action: 'add' | 'remove') => void;
  hideAdd?: boolean;
  /** The new-tab button's name (tooltip and screen readers). */
  addLabel?: string;
};
export type ColumnDef = Loose & { render?: (value: any, record: any, index: number) => React.ReactNode; sorter?: boolean | ((a: any, b: any) => number) };
export type TableProps = Loose & {
  columns?: ColumnDef[];
  pagination?: false | (Loose & { showTotal?: (total: number, range: [number, number]) => React.ReactNode });
  rowKey?: string | ((record: any) => React.Key);
  onRow?: (record: any, index?: number) => Loose;
};
export type PaginationProps = Loose & { onChange?: (page: number, pageSize: number) => void; showTotal?: (total: number, range: [number, number]) => React.ReactNode };
export type ValueChangeProps<T = any> = Loose & { onChange?: (value: T) => void };
export type MenuProps = { items?: any[] };
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- antd-shaped name kept for callers
export type ColumnsType<T = any> = ColumnDef[];
export type DataNode = {
  key: React.Key;
  title?: React.ReactNode;
  children?: DataNode[];
  isLeaf?: boolean;
  selectable?: boolean;
};

const listeners = new Set<(width: number) => void>();
let viewport = typeof window === 'undefined' ? 1200 : window.innerWidth;
if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => {
    viewport = window.innerWidth;
    listeners.forEach((listener) => listener(viewport));
  });
}

function useWidth() {
  const [width, setWidth] = useState(viewport);
  useEffect(() => {
    listeners.add(setWidth);
    return () => { listeners.delete(setWidth); };
  }, []);
  return width;
}

function px(value: unknown) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.endsWith('px')) return Number.parseFloat(value);
  return undefined;
}

function makeIcon(Icon: LucideIcon, spin = false) {
  function Outlined({ className, style, ...rest }: { className?: string; style?: React.CSSProperties }) {
    const size = px(style?.fontSize);
    return (
      <Icon
        className={cn('anticon inline-block', spin && 'animate-spin', className)}
        style={style}
        width={size}
        height={size}
        {...rest}
      />
    );
  }
  return Outlined;
}

export const DatabaseOutlined = makeIcon(Database);
export const CloudOutlined = makeIcon(Cloud);
export const ClusterOutlined = makeIcon(Network);
export const InboxOutlined = makeIcon(Inbox);
export const ApiOutlined = makeIcon(Braces);
export const CheckCircleOutlined = makeIcon(CheckCircle2);
export const UploadOutlined = makeIcon(UploadIcon);
export const SettingOutlined = makeIcon(Settings);
export const LockOutlined = makeIcon(Lock);
export const GlobalOutlined = makeIcon(Globe);
export const FileOutlined = makeIcon(File);
export const SaveOutlined = makeIcon(Save);
export const CloseCircleOutlined = makeIcon(XCircle);
export const LoadingOutlined = makeIcon(Loader2, true);
export const InfoCircleOutlined = makeIcon(Info);
export const EditOutlined = makeIcon(Pencil);
export const ExperimentOutlined = makeIcon(FlaskConical);
export const TableOutlined = makeIcon(Table2);
export const PlusOutlined = makeIcon(Plus);
export const CopyOutlined = makeIcon(Copy);
export const CloseOutlined = makeIcon(X);
export const DownloadOutlined = makeIcon(Download);
export const RocketOutlined = makeIcon(Rocket);
export const SafetyCertificateOutlined = makeIcon(ShieldCheck);
export const ThunderboltOutlined = makeIcon(Zap);
export const UnorderedListOutlined = makeIcon(List);
export const QuestionCircleOutlined = makeIcon(CircleHelp);
export const ScissorOutlined = makeIcon(Scissors);
export const MoreOutlined = makeIcon(MoreHorizontal);
export const CaretRightOutlined = makeIcon(ChevronRight);
export const DownOutlined = makeIcon(ChevronDown);
export const LineChartOutlined = makeIcon(LineChart);
export const SplitCellsOutlined = makeIcon(Columns2);
export const CodeOutlined = makeIcon(Code);
export const ExclamationCircleOutlined = makeIcon(CircleAlert);
export const EyeOutlined = makeIcon(Eye);
export const WarningOutlined = makeIcon(TriangleAlert);
export const DeploymentUnitOutlined = makeIcon(Waypoints);
export const StarOutlined = makeIcon(Star);
export const DeleteOutlined = makeIcon(Trash2);
export const FolderOutlined = makeIcon(Folder);
export const HistoryOutlined = makeIcon(History);
export const ImportOutlined = makeIcon(Import);
export const BulbOutlined = makeIcon(Lightbulb);
export const FileTextOutlined = makeIcon(FileText);
export const NodeIndexOutlined = makeIcon(Waypoints);
export const CompressOutlined = makeIcon(Columns2);
export const ReloadOutlined = makeIcon(RefreshCw);
export const SearchOutlined = makeIcon(Search);

function scope(node: React.ReactNode) {
  return <AicserUi>{node}</AicserUi>;
}

export function Button({
  type = 'default',
  danger,
  size,
  icon,
  loading,
  children,
  className,
  htmlType,
  block,
  disabled,
  ...rest
}: any) {
  const variant = danger && (type === 'primary' || type === 'default')
    ? 'destructive'
    : type === 'primary'
      ? 'default'
      : type === 'link'
        ? 'link'
        : type === 'text'
          ? 'ghost'
          : 'outline';
  const iconOnly = Boolean(icon) && !children;
  const uiSize = iconOnly
    ? (size === 'small' ? 'icon-sm' : 'icon')
    : size === 'small'
      ? 'sm'
      : size === 'large'
        ? 'lg'
        : 'default';
  return scope(
    <UiButton
      type={htmlType || 'button'}
      variant={variant}
      size={uiSize}
      disabled={disabled || loading}
      className={cn(
        'ant-btn',
        type === 'primary' && 'ant-btn-primary',
        type === 'text' && 'ant-btn-text',
        type === 'link' && 'ant-btn-link',
        danger && 'ant-btn-dangerous',
        size === 'small' && 'ant-btn-sm',
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner /> : icon ? <span className="anticon inline-flex">{icon}</span> : null}
      {children}
    </UiButton>,
  );
}

function FieldLabel({ label, required, help, children, style, className }: any) {
  return (
    <label className={cn('mb-3 flex flex-col gap-1 text-sm', className)} style={style}>
      {label ? (
        <span className="font-medium">
          {label}
          {required ? <span className="ml-1 text-destructive">*</span> : null}
        </span>
      ) : null}
      {children}
      {help ? <span className="text-xs text-muted-foreground">{help}</span> : null}
    </label>
  );
}

export function Form({ children, className, style, onSubmit }: any) {
  return scope(
    <form
      className={className}
      style={style}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.(event);
      }}
    >
      {children}
    </form>,
  );
}
Form.Item = FieldLabel;

function TextInput({ allowClear, value, onChange, prefix, suffix, showCount, maxLength, onPressEnter, addonBefore, addonAfter, size, ...rest }: TextInputProps) {
  const uiText = useUiText();
  return scope(
    <span className="inline-flex w-full items-center gap-1">
      {addonBefore}
      {prefix ? <span className="text-muted-foreground">{prefix}</span> : null}
      <UiInput
        {...rest}
        value={value ?? ''}
        maxLength={maxLength}
        className={cn(size === 'small' && 'h-8', rest.className)}
        onChange={onChange}
        onKeyDown={(event) => {
          rest.onKeyDown?.(event);
          if (event.key === 'Enter') onPressEnter?.(event);
        }}
      />
      {allowClear && value ? (
        <button type="button" className="text-muted-foreground" onClick={() => onChange?.({ target: { value: '' } })} aria-label={uiText("Clear")}>
          <X className="size-3.5" />
        </button>
      ) : null}
      {suffix}
      {addonAfter}
      {showCount && maxLength ? <span className="text-xs text-muted-foreground">{String(value ?? '').length}/{maxLength}</span> : null}
    </span>,
  );
}

function PasswordInput(props: TextInputProps) {
  return <TextInput {...props} type="password" autoComplete="new-password" />;
}

function TextAreaInput({ value, onChange, rows, ...rest }: Loose & { onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void }) {
  return scope(<Textarea value={value ?? ''} onChange={onChange} rows={rows} {...rest} />);
}

export function Input(props: TextInputProps) {
  return <TextInput {...props} />;
}
Input.Password = PasswordInput;
Input.TextArea = TextAreaInput;

function plainLabel(label: React.ReactNode): string {
  if (label == null || typeof label === 'boolean') return '';
  if (typeof label === 'string' || typeof label === 'number') return String(label);
  if (Array.isArray(label)) return label.map(plainLabel).join(' ').replace(/\s+/g, ' ').trim();
  if (React.isValidElement(label)) return plainLabel((label.props as { children?: React.ReactNode }).children);
  return '';
}

function optionNodes(children: React.ReactNode) {
  const options: { value: any; label: React.ReactNode; disabled?: boolean }[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const props = child.props as any;
    if (props && 'value' in props) options.push({ value: props.value, label: props.children, disabled: props.disabled });
  });
  return options;
}

export function Option(_props: any) {
  return null;
}

export function Select({
  value,
  onChange,
  options,
  children,
  mode,
  allowClear,
  showSearch,
  placeholder,
  disabled,
  loading,
  style,
  className,
  size,
  id,
  'aria-label': ariaLabel,
}: SelectProps) {
  const list = (options?.length ? options : optionNodes(children)) as { value: any; label: React.ReactNode; disabled?: boolean }[];
  const multiple = mode === 'multiple' || mode === 'tags';
  const [query, setQuery] = useState('');
  const selected = multiple ? (Array.isArray(value) ? value : []) : value;
  const labelOf = (item: any) => plainLabel(list.find((option) => String(option.value) === String(item))?.label) || String(item ?? '');
  const filtered = list.filter((option) => plainLabel(option.label).toLowerCase().includes(query.toLowerCase()));
  const emit = (next: any) => onChange?.(next);
  const comboOptions = list.map((option) => ({
    value: String(option.value),
    label: plainLabel(option.label) || String(option.value),
    disabled: option.disabled,
  }));
  if (!multiple && value != null && value !== '' && !comboOptions.some((option) => option.value === String(value))) {
    comboOptions.unshift({ value: String(value), label: String(value), disabled: false });
  }

  const control = multiple ? (
    <UiPopover>
      <PopoverTrigger asChild>
        <UiButton type="button" variant="outline" size={size === 'small' ? 'sm' : 'default'} disabled={disabled || loading} aria-label={ariaLabel} className="w-full justify-between font-normal">
          <span className="truncate">{selected.length ? selected.map(labelOf).join(', ') : placeholder}</span>
          <ChevronDown />
        </UiButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72">
        <UiInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder={placeholder} />
        <div className="max-h-56 overflow-auto">
          {filtered.map((option) => {
            const checked = selected.some((item: any) => String(item) === String(option.value));
            return (
              <label key={String(option.value)} className="flex items-center gap-2 px-1 py-1">
                <Checkbox
                  disabled={option.disabled}
                  checked={checked}
                  onCheckedChange={(next) => {
                    emit(next === true
                      ? [...selected, option.value]
                      : selected.filter((item: any) => String(item) !== String(option.value)));
                  }}
                />
                <span>{plainLabel(option.label) || String(option.value)}</span>
              </label>
            );
          })}
        </div>
      </PopoverContent>
    </UiPopover>
  ) : showSearch || list.length > 8 ? (
    <span className="group/clear relative flex w-full items-center">
      <Combobox
        className="min-w-0 flex-1"
        value={value == null || value === '' ? undefined : String(value)}
        options={comboOptions}
        placeholder={placeholder}
        disabled={disabled || loading}
        aria-label={ariaLabel}
        onChange={(next) => {
          const match = list.find((option) => String(option.value) === next);
          emit(match ? match.value : next);
        }}
      />
      {allowClear && value != null && value !== '' ? (
        // A small × at the right end, on hover or keyboard focus.
        <button type="button" aria-label={placeholder || 'Clear'} onMouseDown={(e) => e.preventDefault()}
          className="absolute right-7 top-1/2 z-10 flex size-4 -translate-y-1/2 items-center justify-center rounded-full bg-muted text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/clear:opacity-100"
          onClick={(e) => { e.stopPropagation(); emit(undefined); }}>
          <X className="size-3" />
        </button>
      ) : null}
    </span>
  ) : (
    <NativeSelect
      id={id}
      aria-label={ariaLabel}
      disabled={disabled || loading}
      className="w-full"
      value={value == null ? '' : String(value)}
      onChange={(event) => {
        const match = list.find((option) => String(option.value) === event.target.value);
        emit(event.target.value === '' ? undefined : match ? match.value : event.target.value);
      }}
    >
      {placeholder || allowClear ? <NativeSelectOption value="">{placeholder || ''}</NativeSelectOption> : null}
      {list.map((option) => (
        <NativeSelectOption key={String(option.value)} value={String(option.value)} disabled={option.disabled}>
          {plainLabel(option.label) || String(option.value)}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );

  return scope(<span className={cn('inline-flex min-w-0', className)} style={style}>{loading ? <Spinner /> : null}{control}</span>);
}
Select.Option = Option;

const RadioContext = React.createContext<{ value?: any; onChange?: (value: any) => void }>({});

export function Radio({ value, children, disabled, style }: any) {
  const group = React.useContext(RadioContext);
  return (
    <label className="inline-flex items-center gap-2 text-sm" style={style}>
      <input
        type="radio"
        disabled={disabled}
        checked={group.value === value}
        onChange={() => group.onChange?.(value)}
      />
      {children}
    </label>
  );
}
Radio.Button = Radio;

export function RadioGroup({ value, onChange, options, optionType, children, style, className }: RadioGroupProps) {
  const emit = (next: any) => onChange?.({ target: { value: next } });
  return scope(
    <RadioContext.Provider value={{ value, onChange: emit }}>
      <div className={cn('flex flex-wrap gap-2', optionType === 'button' && 'ant-radio-group', className)} style={style}>
        {options
          ? options.map((option: any) => (
            <button
              type="button"
              key={String(option.value)}
              className={cn('rounded-md border px-3 py-1 text-sm', value === option.value && 'border-primary bg-primary text-primary-foreground')}
              onClick={() => emit(option.value)}
            >
              {option.label}
            </button>
          ))
          : children}
      </div>
    </RadioContext.Provider>,
  );
}
Radio.Group = RadioGroup;

export function Switch({ checked, onChange, disabled, size, ...rest }: SwitchProps) {
  return scope(
    <UiSwitch
      checked={Boolean(checked)}
      disabled={disabled}
      onCheckedChange={(next) => onChange?.(next)}
      className={size === 'small' ? 'scale-90' : undefined}
      {...rest}
    />,
  );
}

const TAG_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline' | 'warning'> = {
  success: 'default', green: 'default', processing: 'default',
  warning: 'warning', gold: 'warning', orange: 'warning',
  error: 'destructive', red: 'destructive',
  blue: 'secondary', purple: 'secondary', cyan: 'secondary',
};

export function Tag({ color, children, icon, style, className, closable, onClose }: any) {
  const uiText = useUiText();
  return scope(
    <UiBadge variant={TAG_VARIANT[color] || 'outline'} className={className} style={style}>
      {icon}
      {children}
      {closable ? <button type="button" onClick={onClose} aria-label={uiText("Close")}><X className="size-3" /></button> : null}
    </UiBadge>,
  );
}

export function Alert({ message, description, type = 'info', showIcon, style, className, action }: any) {
  const variant = type === 'error' ? 'destructive' : type === 'warning' ? 'warning' : type === 'success' ? 'success' : 'info';
  return scope(
    <UiAlert variant={variant} title={message} className={className} style={style} action={action}>
      {description ? <div className="text-muted-foreground">{description}</div> : null}
      {showIcon ? null : null}
    </UiAlert>,
  );
}

export function Card({ title, extra, children, style, className, onClick, hoverable }: any) {
  return scope(
    <div
      className={cn('rounded-xl bg-card p-4 text-sm ring-1 ring-foreground/10', hoverable && 'cursor-pointer', className)}
      style={style}
      onClick={onClick}
    >
      {title || extra ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="font-medium">{title}</div>
          {extra}
        </div>
      ) : null}
      {children}
    </div>,
  );
}

export function Row({ gutter, children, style, className }: any) {
  const gap = Array.isArray(gutter) ? gutter[0] : gutter || 0;
  return <div className={className} style={{ display: 'grid', gridTemplateColumns: 'repeat(24, minmax(0, 1fr))', gap, ...style }}>{children}</div>;
}

export function Col({ span, xs, sm, md, lg, children, style, className }: any) {
  const width = useWidth();
  let columns = span ?? 24;
  if (xs != null && width < 576) columns = xs;
  if (sm != null && width >= 576) columns = sm;
  if (md != null && width >= 768) columns = md;
  if (lg != null && width >= 992) columns = lg;
  if (span != null && xs == null && sm == null && md == null && lg == null) columns = span;
  return <div className={className} style={{ gridColumn: `span ${columns} / span ${columns}`, minWidth: 0, ...style }}>{children}</div>;
}

export function Space({ children, style, className, size, wrap, orientation, direction }: any) {
  const gap = size === 'small' || size === 4 ? 4 : size === 'large' ? 16 : typeof size === 'number' ? size : 8;
  const vertical = orientation === 'vertical' || direction === 'vertical';
  return (
    <div className={className} style={{ display: 'flex', flexDirection: vertical ? 'column' : 'row', flexWrap: wrap ? 'wrap' : undefined, alignItems: vertical ? 'stretch' : 'center', gap, ...style }}>
      {children}
    </div>
  );
}
Space.Compact = function Compact({ children, style, className }: any) {
  return <div className={cn('flex w-full items-center', className)} style={style}>{children}</div>;
};

function Text({ children, type, strong, code, style, className, ellipsis }: any) {
  return (
    <span
      className={cn(type === 'secondary' && 'text-muted-foreground', strong && 'font-semibold', code && 'font-mono', ellipsis && 'block truncate', className)}
      style={style}
    >
      {children}
    </span>
  );
}
function Title({ children, level = 4, style, className }: any) {
  const TagName = (`h${Math.min(level + 1, 6)}`) as keyof React.JSX.IntrinsicElements;
  return <TagName className={cn('font-semibold', className)} style={{ margin: 0, ...style }}>{children}</TagName>;
}
function Paragraph({ children, style, className, type }: any) {
  return <p className={cn(type === 'secondary' && 'text-muted-foreground', className)} style={style}>{children}</p>;
}
export const Typography = { Text, Title, Paragraph };
export { Text, Title, Paragraph };

export function Divider({ orientation, style, className, children }: any) {
  if (orientation === 'vertical') {
    return <span className={cn('mx-1 inline-block h-4 w-px bg-border', className)} style={style} />;
  }
  return <div className={cn('my-3 h-px w-full bg-border', className)} style={style}>{children}</div>;
}

export function Steps({ current = 0, items = [], style, className, orientation }: any) {
  const vertical = orientation === 'vertical';
  return scope(
    <ol className={cn('m-0 flex list-none gap-3 p-0', vertical && 'flex-col', className)} style={style}>
      {items.map((item: any, index: number) => (
        <li key={item.key ?? index} className="flex items-start gap-2 text-sm">
          <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-full border text-xs', index < current && 'border-primary bg-primary/15', index === current && 'border-primary bg-primary text-primary-foreground', index > current && 'text-muted-foreground')}>
            {index < current ? <CheckCircle2 className="size-3.5" /> : index + 1}
          </span>
          <span>
            <span className="block font-medium">{item.title}</span>
            {item.description || item.content ? <span className="block text-xs text-muted-foreground">{item.description || item.content}</span> : null}
          </span>
        </li>
      ))}
    </ol>,
  );
}

export function Tabs({
  activeKey,
  onChange,
  items = [],
  tabBarExtraContent,
  className,
  onEdit,
  destroyOnHidden,
  hideAdd,
  addLabel,
}: TabsProps) {
  const extra = tabBarExtraContent?.right || tabBarExtraContent?.left || (React.isValidElement(tabBarExtraContent) ? tabBarExtraContent : null);
  // A new-tab button right after the last tab (as in a browser); the tab list shrinks and scrolls before it moves.
  const canAdd = Boolean(onEdit) && !hideAdd;
  return (
    <div className={cn('ant-tabs ant-tabs-top flex min-h-0 flex-col', className)}>
      <div className="ant-tabs-nav flex items-center gap-2">
        <div className={cn('ant-tabs-nav-wrap min-w-0 overflow-auto', canAdd ? 'flex-initial' : 'flex-1')}>
          <div className="ant-tabs-nav-list flex" role="tablist">
            {items.map((item: any) => {
              const active = item.key === activeKey;
              return (
                <div
                  key={item.key}
                  data-node-key={item.key}
                  className={cn('ant-tabs-tab', active && 'ant-tabs-tab-active')}
                  onClick={() => onChange?.(item.key)}
                >
                  <div className="ant-tabs-tab-btn">{item.label}</div>
                  {item.closable ? (
                    <button
                      type="button"
                      className="ant-tabs-tab-remove"
                      onClick={(event) => {
                        event.stopPropagation();
                        onEdit?.(item.key, 'remove');
                      }}
                    >
                      <X className="size-3" />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
        {canAdd ? (
          <>
            <button
              type="button"
              className="ant-tabs-nav-add shrink-0"
              aria-label={addLabel || 'New tab'}
              title={addLabel || 'New tab'}
              onClick={() => onEdit?.(undefined, 'add')}
            >
              <Plus className="size-3.5" />
            </button>
            <div className="flex-1" />
          </>
        ) : null}
        {extra ? <div className="ant-tabs-extra-content ant-tabs-nav-extra-content shrink-0">{extra}</div> : null}
      </div>
      <div className="ant-tabs-content-holder ant-tabs-body-holder min-h-0 flex-1">
        <div className="ant-tabs-body flex min-h-0 flex-1 flex-col">
          {items.map((item: any) => {
            const active = item.key === activeKey;
            if (!active && destroyOnHidden) return null;
            return (
              <div
                key={item.key}
                className={cn('ant-tabs-content ant-tabs-tabpane', active ? 'ant-tabs-content-active ant-tabs-tabpane-active' : 'ant-tabs-content-hidden ant-tabs-tabpane-hidden')}
              >
                {item.children}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function collectPanels(children: React.ReactNode) {
  const panels: { key: string; header: React.ReactNode; children: React.ReactNode }[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const props = child.props as any;
    panels.push({ key: String(child.key ?? props.header), header: props.header, children: props.children });
  });
  return panels;
}

export function Collapse({ children, items, defaultActiveKey, className }: any) {
  const panels = items
    ? items.map((item: any) => ({ key: String(item.key), header: item.label, children: item.children }))
    : collectPanels(children);
  const initial = Array.isArray(defaultActiveKey) ? defaultActiveKey.map(String) : defaultActiveKey ? [String(defaultActiveKey)] : [];
  return scope(
    <Accordion type="multiple" defaultValue={initial} className={className}>
      {panels.map((panel: any) => (
        <AccordionItem key={panel.key} value={panel.key}>
          <AccordionTrigger>{panel.header}</AccordionTrigger>
          <AccordionContent>{panel.children}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>,
  );
}
export function Panel(_props: any) {
  return null;
}
Collapse.Panel = Panel;

export function Table({ dataSource = [], columns = [], rowKey, pagination, loading, locale, className, size, onRow }: TableProps) {
  const paged = pagination || undefined;
  const pageSize = paged ? paged.pageSize || 10 : dataSource.length || 1;
  const [page, setPage] = useState<number>(paged?.current || 1);
  const rows = pagination === false ? dataSource : dataSource.slice((page - 1) * pageSize, page * pageSize);
  const keyOf = (record: any, index: number) => {
    if (typeof rowKey === 'function') return rowKey(record);
    if (typeof rowKey === 'string' && record?.[rowKey] != null) return record[rowKey];
    return index;
  };
  const pageCount = Math.max(1, Math.ceil(dataSource.length / pageSize));
  return scope(
    <div className={cn('overflow-auto', className)}>
      {loading ? <Spinner /> : null}
      {rows.length === 0 && locale?.emptyText ? locale.emptyText : (
        <table className={cn('w-full border-collapse text-sm', size === 'small' && 'text-xs')}>
          <thead>
            <tr>
              {columns.map((column: any) => (
                <th key={column.key || column.dataIndex} className="border-b px-2 py-1.5 text-left font-medium" style={{ width: column.width }}>{column.title}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((record: any, index: number) => (
              <tr key={keyOf(record, index)} {...(onRow?.(record, index) || {})}>
                {columns.map((column: any) => {
                  const value = column.dataIndex ? record?.[column.dataIndex] : undefined;
                  return (
                    <td key={column.key || column.dataIndex} className={cn('border-b px-2 py-1.5 align-top', column.ellipsis && 'max-w-[240px] truncate')}>
                      {column.render ? column.render(value, record, index) : value}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pagination !== false && dataSource.length > pageSize ? (
        <div className="mt-2 flex items-center justify-end gap-2 text-xs">
          <button type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}><UiText s="Prev" /></button>
          <span>{page} / {pageCount}</span>
          <button type="button" disabled={page >= pageCount} onClick={() => setPage((current) => current + 1)}><UiText s="Next" /></button>
        </div>
      ) : null}
    </div>,
  );
}

export function Pagination({ current = 1, pageSize = 10, total = 0, onChange, showSizeChanger, simple, showTotal, size }: PaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const to = Math.min(total, current * pageSize);
  return scope(
    <div className={cn('flex items-center gap-2 text-xs', size === 'small' && 'text-[11px]')}>
      {showTotal && !simple ? <span>{showTotal(total, [from, to])}</span> : null}
      <button type="button" disabled={current <= 1} onClick={() => onChange?.(current - 1, pageSize)}><UiText s="Prev" /></button>
      {!simple ? <span>{current} / {pageCount}</span> : <span>{current}</span>}
      <button type="button" disabled={current >= pageCount} onClick={() => onChange?.(current + 1, pageSize)}><UiText s="Next" /></button>
      {showSizeChanger ? (
        <select value={pageSize} onChange={(event) => onChange?.(1, Number(event.target.value))}>
          {[10, 20, 50, 100].map((sizeOption) => <option key={sizeOption} value={sizeOption}>{sizeOption}</option>)}
        </select>
      ) : null}
    </div>,
  );
}

export function Modal({
  open,
  title,
  children,
  onCancel,
  onOk,
  okText = 'OK',
  cancelText = 'Cancel',
  footer,
  confirmLoading,
  okButtonProps,
  width,
  className,
  styles,
  style,
}: any) {
  const [pending, setPending] = useState(false);
  const footerNode = footer === null
    ? null
    : footer !== undefined
      ? footer
      : (
        <>
          <Button onClick={onCancel}>{cancelText}</Button>
          <Button
            type="primary"
            loading={confirmLoading || pending}
            disabled={okButtonProps?.disabled}
            onClick={() => {
              const result = onOk?.();
              if (result && typeof result.then === 'function') {
                setPending(true);
                result.finally(() => setPending(false));
              }
            }}
          >
            {okText}
          </Button>
        </>
      );
  const resolvedWidth =
    typeof width === 'number'
      ? `min(${Math.min(width, 960)}px, calc(100vw - 1.5rem))`
      : width || undefined;
  return (
    <Dialog open={Boolean(open)} onOpenChange={(next) => { if (!next) onCancel?.(); }}>
      <DialogContent
        className={cn('flex max-h-[88dvh] flex-col overflow-hidden sm:max-w-none', className)}
        style={{ ...style, width: resolvedWidth, maxWidth: 'calc(100vw - 1.5rem)' }}
      >
        {title ? <DialogHeader className="min-w-0"><DialogTitle className="truncate">{title}</DialogTitle></DialogHeader> : null}
        <div className="min-h-0 min-w-0 overflow-y-auto overflow-x-hidden" style={styles?.body}>{children}</div>
        {footerNode ? <DialogFooter className="min-w-0 flex-wrap gap-2">{footerNode}</DialogFooter> : null}
      </DialogContent>
    </Dialog>
  );
}

export function Drawer({ open, title, children, onClose, width, placement = 'right', styles, className }: any) {
  return (
    <Sheet open={Boolean(open)} onOpenChange={(next) => { if (!next) onClose?.(); }}>
      <SheetContent
        side={placement}
        className={cn('sm:max-w-none data-[side=right]:sm:max-w-none', className)}
        style={{ width: typeof width === 'number' ? width : width, maxWidth: '100vw' }}
      >
        {title ? <SheetHeader style={styles?.header}><SheetTitle>{title}</SheetTitle></SheetHeader> : null}
        <div className="min-h-0 flex-1 overflow-auto" style={styles?.body}>{children}</div>
      </SheetContent>
    </Sheet>
  );
}

export function Tooltip({ title, children }: any) {
  if (title == null || title === '') return children;
  return (
    <UiTooltip>
      <TooltipTrigger asChild><span className="inline-flex">{children}</span></TooltipTrigger>
      <TooltipContent>{title}</TooltipContent>
    </UiTooltip>
  );
}

export function Popover({ content, title, children, open, onOpenChange }: any) {
  return (
    <UiPopover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild><span className="inline-flex">{children}</span></PopoverTrigger>
      <PopoverContent align="end">
        {title ? <div className="font-medium">{title}</div> : null}
        {content}
      </PopoverContent>
    </UiPopover>
  );
}

export function Dropdown({ menu, children }: any) {
  const items = menu?.items || [];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><span className="inline-flex">{children}</span></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item: any) => item?.type === 'divider'
          ? <DropdownMenuSeparator key={item.key || 'divider'} />
          : (
            <DropdownMenuItem
              key={item.key}
              disabled={item.disabled}
              variant={item.danger ? 'destructive' : 'default'}
              onSelect={() => item.onClick?.({ key: item.key })}
            >
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Badge({ count, children, status, text, color, size }: any) {
  if (status || text) {
    return scope(
      <span className="inline-flex items-center gap-1 text-xs">
        <UiBadge variant={status === 'error' ? 'destructive' : status === 'warning' ? 'warning' : 'secondary'} className={size === 'small' ? 'text-[10px]' : undefined}>{text}</UiBadge>
      </span>,
    );
  }
  return scope(
    <span className="relative inline-flex">
      {children}
      {count ? <span className="absolute -right-1 -top-1 rounded-full bg-primary px-1 text-[10px] text-primary-foreground" style={color ? { background: color } : undefined}>{count}</span> : null}
    </span>,
  );
}

export function Segmented({ value, onChange, options = [], className, size, label }: ValueChangeProps) {
  return scope(
    <div role="radiogroup" aria-label={label || 'segmented'} className={cn('ant-segmented inline-flex gap-0.5 rounded-md bg-muted p-0.5', className)}>
      {options.map((option: any) => (
        <button
          key={option.value}
          type="button"
          title={option.title}
          className={cn('ant-segmented-item inline-flex items-center gap-1 rounded px-2 py-1 text-xs', size === 'small' && 'py-0.5', value === option.value && 'ant-segmented-item-selected bg-background')}
          onClick={() => onChange?.(option.value)}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>,
  );
}

export function Progress({ percent = 0, style, className }: any) {
  return scope(<UiProgress value={percent} className={className} style={style} />);
}

export function Rate({ value = 0, onChange, count = 5, disabled }: ValueChangeProps<number>) {
  return scope(
    <span className="inline-flex">
      {Array.from({ length: count }, (_, index) => {
        const next = index + 1;
        return (
          <button key={next} type="button" disabled={disabled} aria-label={String(next)} onClick={() => onChange?.(next)}>
            <Star className={cn('size-4', next <= value ? 'fill-current text-amber-500' : 'text-muted-foreground')} />
          </button>
        );
      })}
    </span>,
  );
}

export function Spin({ size, tip }: any) {
  return scope(
    <span className="inline-flex flex-col items-center gap-2">
      <Spinner className={size === 'small' ? 'size-4' : 'size-6'} />
      {tip}
    </span>,
  );
}

export function Empty({ description, children, image: _image, style, className }: any) {
  return scope(
    <div className={cn('flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground', className)} style={style}>
      <Inbox className="size-5" />
      <div>{description}</div>
      {children}
    </div>,
  );
}
Empty.PRESENTED_IMAGE_SIMPLE = null;

function addFiles(files: File[], multiple: boolean, current: any[], beforeUpload?: (file: File) => any) {
  const accepted: any[] = [];
  files.forEach((file) => {
    const result = beforeUpload?.(file);
    if (result === false || result === undefined) {
      accepted.push({
        uid: `${file.name}-${file.size}-${file.lastModified}`,
        name: file.name,
        size: file.size,
        status: 'done',
        originFileObj: file,
      });
    }
  });
  if (!accepted.length) return current;
  return multiple ? [...current, ...accepted] : accepted.slice(0, 1);
}

export function Dragger({
  accept, multiple, beforeUpload, onChange, fileList, children, disabled, style, className,
}: UploadProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const take = (list: FileList | null) => {
    if (!list?.length) return;
    const next = addFiles(Array.from(list), Boolean(multiple), fileList || [], beforeUpload);
    onChange?.({ file: next[next.length - 1], fileList: next });
  };
  return scope(
    <div
      className={cn('rounded-lg border border-dashed p-6 text-center', disabled && 'opacity-50', className)}
      style={style}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (!disabled) take(event.dataTransfer.files);
      }}
      onClick={() => { if (!disabled) inputRef.current?.click(); }}
    >
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        onChange={(event) => {
          take(event.target.files);
          event.target.value = '';
        }}
      />
      {children}
    </div>,
  );
}

export function Upload(props: UploadProps) {
  return <Dragger {...props} />;
}
Upload.Dragger = Dragger;

function TreeNodes({ nodes, expanded, toggle }: { nodes: DataNode[]; expanded: Set<React.Key>; toggle: (key: React.Key) => void }) {
  const uiText = useUiText();
  return (
    <ul className="m-0 list-none p-0">
      {nodes.map((node) => {
        const open = expanded.has(node.key);
        return (
          <li key={node.key} className="py-0.5">
            <div className="flex items-start gap-1">
              {node.children?.length ? (
                <button type="button" className="mt-0.5" onClick={() => toggle(node.key)} aria-label={uiText("Toggle")}>
                  <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
                </button>
              ) : <span className="inline-block w-3.5" />}
              <div className="min-w-0 flex-1">{node.title}</div>
            </div>
            {open && node.children?.length ? (
              <div className="pl-4">
                <TreeNodes nodes={node.children} expanded={expanded} toggle={toggle} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function collectKeys(nodes: DataNode[], into: React.Key[]) {
  nodes.forEach((node) => {
    if (node.children?.length) {
      into.push(node.key);
      collectKeys(node.children, into);
    }
  });
}

export function Tree({ treeData = [], expandedKeys, onExpand, defaultExpandAll, className }: any) {
  const allKeys = useMemo(() => {
    const keys: React.Key[] = [];
    collectKeys(treeData, keys);
    return keys;
  }, [treeData]);
  const [local, setLocal] = useState<React.Key[]>(() => (defaultExpandAll ? allKeys : []));
  const expanded = new Set<React.Key>(expandedKeys ?? local);
  const toggle = (key: React.Key) => {
    const next = new Set(expanded);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    const list = Array.from(next);
    if (!expandedKeys) setLocal(list);
    onExpand?.(list);
  };
  return <div className={className}><TreeNodes nodes={treeData} expanded={expanded} toggle={toggle} /></div>;
}

export function useBreakpoint() {
  const width = useWidth();
  return {
    xs: width >= 480,
    sm: width >= 576,
    md: width >= 768,
    lg: width >= 992,
    xl: width >= 1200,
    xxl: width >= 1600,
  };
}

export const Grid = { useBreakpoint };

export function Layout({ children, className, style }: any) {
  return <div className={className} style={style}>{children}</div>;
}
Layout.Sider = Layout;
Layout.Content = Layout;

export function Menu(_props: any) {
  return null;
}
