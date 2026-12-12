import React from 'react';
import { createPortal } from 'react-dom';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { X, Copy, Check, ChevronDown, Eye, EyeOff } from 'lucide-react';
import { useI18n } from '../../i18n';

export function cn(...inputs: Array<string | false | null | undefined>): string {
  return twMerge(clsx(inputs));
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export function Button({
  className,
  variant = 'primary',
  size = 'md',
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl font-medium transition-all focus:outline-none focus:ring-2 focus:ring-slate-900/15 disabled:pointer-events-none disabled:opacity-45',
        variant === 'primary' &&
          'bg-gradient-to-b from-slate-800 to-slate-950 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_6px_16px_-6px_rgba(15,23,42,0.45)] hover:from-slate-700 hover:to-slate-900 active:scale-[0.985]',
        variant === 'secondary' &&
          'border border-white/85 bg-white/65 text-slate-700 ring-1 ring-slate-900/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_2px_8px_-4px_rgba(15,23,42,0.08)] backdrop-blur-md hover:bg-white/90 hover:text-slate-950 active:scale-[0.99]',
        variant === 'ghost' &&
          'text-slate-600 hover:bg-white/60 hover:text-slate-950',
        variant === 'danger' &&
          'border border-rose-200/80 bg-rose-50/85 text-rose-700 hover:bg-rose-100/90 hover:text-rose-800',
        variant === 'success' &&
          'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700',
        size === 'xs' && 'rounded-lg px-2.5 py-1 text-xs',
        size === 'sm' && 'px-3 py-1.5 text-xs',
        size === 'md' && 'px-4 py-2 text-sm',
        size === 'lg' && 'px-5 py-2.5 text-sm',
        className,
      )}
      {...props}
    />
  );
}

interface BadgeProps {
  children: React.ReactNode;
  tone?: 'slate' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'cyan';
  className?: string;
}

export function Badge({ children, tone = 'slate', className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium backdrop-blur-sm',
        tone === 'slate' && 'border-slate-200/80 bg-white/65 text-slate-600',
        tone === 'indigo' && 'border-slate-300/80 bg-slate-900/6 text-slate-800',
        tone === 'emerald' && 'border-emerald-200/90 bg-emerald-50/85 text-emerald-700',
        tone === 'amber' && 'border-amber-200/90 bg-amber-50/85 text-amber-800',
        tone === 'rose' && 'border-rose-200/90 bg-rose-50/85 text-rose-700',
        tone === 'cyan' && 'border-sky-200/90 bg-sky-50/85 text-sky-700',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Card({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn('glass-panel rounded-[20px]', className)}>{children}</div>;
}

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'w-full rounded-xl border border-slate-200/90 bg-white/75 px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 shadow-2xs backdrop-blur-sm transition focus:border-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/8 disabled:bg-slate-100/60 disabled:text-slate-500',
        className,
      )}
      {...props}
    />
  );
}

interface PasswordInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** Blocks browser password managers from silently autofilling saved login passwords into admin/secret fields. */
  preventAutofill?: boolean;
}

export function PasswordInput({
  className,
  preventAutofill = false,
  readOnly,
  onFocus,
  onPointerDown,
  disabled,
  ...props
}: PasswordInputProps) {
  const { t } = useI18n();
  const [visible, setVisible] = React.useState(false);
  const [autofillLocked, setAutofillLocked] = React.useState(preventAutofill);

  React.useEffect(() => {
    setAutofillLocked(preventAutofill);
  }, [preventAutofill]);

  const unlock = () => {
    if (autofillLocked) setAutofillLocked(false);
  };

  return (
    <div className="relative">
      <input
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        readOnly={readOnly || autofillLocked}
        onPointerDown={(e) => {
          unlock();
          onPointerDown?.(e);
        }}
        onFocus={(e) => {
          unlock();
          onFocus?.(e);
        }}
        className={cn(
          'w-full rounded-xl border border-slate-200/90 bg-white/75 py-2 pl-3.5 pr-10 text-sm text-slate-900 placeholder-slate-400 shadow-2xs backdrop-blur-sm transition focus:border-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/8 disabled:bg-slate-100/60 disabled:text-slate-500',
          className,
        )}
        {...props}
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? t('Hide password') : t('Show password')}
        title={visible ? t('Hide password') : t('Show password')}
        className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded-lg p-1 text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-700 disabled:pointer-events-none disabled:opacity-40"
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'w-full rounded-xl border border-slate-200/90 bg-white/75 px-3.5 py-2 text-sm text-slate-900 placeholder-slate-400 shadow-2xs backdrop-blur-sm transition focus:border-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/8',
        className,
      )}
      {...props}
    />
  );
}

interface SelectOptionItem {
  value: string;
  label: string;
  disabled?: boolean;
}

function extractSelectOptions(children: React.ReactNode): SelectOptionItem[] {
  const options: SelectOptionItem[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      const fragProps = child.props as { children?: React.ReactNode };
      options.push(...extractSelectOptions(fragProps.children));
      return;
    }
    if (child.type === 'option') {
      const props = child.props as {
        value?: string | number;
        disabled?: boolean;
        children?: React.ReactNode;
      };
      const label =
        typeof props.children === 'string' || typeof props.children === 'number'
          ? String(props.children)
          : Array.isArray(props.children)
            ? props.children.map((c) => (c == null ? '' : String(c))).join('')
            : '';
      options.push({
        value: props.value !== undefined ? String(props.value) : label,
        label,
        disabled: Boolean(props.disabled),
      });
    }
  });
  return options;
}

export function Select({
  className,
  value,
  defaultValue,
  onChange,
  disabled,
  children,
  name,
  id,
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  const options = React.useMemo(() => extractSelectOptions(children), [children]);
  const [open, setOpen] = React.useState(false);
  const [internalVal, setInternalVal] = React.useState(
    defaultValue !== undefined ? String(defaultValue) : options[0]?.value ?? '',
  );
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = React.useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  } | null>(null);

  const currentVal = value !== undefined ? String(value) : internalVal;
  const selectedOpt = options.find((o) => o.value === currentVal) ?? options[0];

  const updatePosition = React.useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const estHeight = Math.min(260, options.length * 38 + 16);
    const openUp = spaceBelow < estHeight && rect.top > estHeight;
    setPos({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left: rect.left,
      width: rect.width,
      openUp,
    });
  }, [options.length]);

  React.useEffect(() => {
    if (!open) return;
    updatePosition();

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleScrollOrResize = (e: Event) => {
      if (e.target && menuRef.current?.contains(e.target as Node)) return;
      updatePosition();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, updatePosition]);

  const handleSelect = (optValue: string) => {
    if (value === undefined) setInternalVal(optValue);
    setOpen(false);
    if (onChange) {
      const synthetic = {
        target: { value: optValue, name: name ?? '' },
        currentTarget: { value: optValue, name: name ?? '' },
      } as unknown as React.ChangeEvent<HTMLSelectElement>;
      onChange(synthetic);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        className={cn(
          'flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-white/75 px-3.5 py-2 text-left text-sm text-slate-900 shadow-2xs backdrop-blur-sm transition hover:bg-white/95 focus:border-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/8 disabled:pointer-events-none disabled:bg-slate-100/60 disabled:text-slate-500',
          open && 'border-slate-400 bg-white ring-2 ring-slate-900/8',
          className,
        )}
      >
        <span className="truncate">{selectedOpt?.label ?? '—'}</span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-slate-400 transition-transform duration-150',
            open && 'rotate-180 text-slate-700',
          )}
        />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              minWidth: pos.width,
              transform: pos.openUp ? 'translateY(-100%)' : undefined,
            }}
            className="glass-elevated !bg-white/95 z-[200] max-h-64 overflow-y-auto rounded-2xl p-1.5"
          >
            {options.map((opt) => {
              const isSelected = opt.value === currentVal;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  onClick={() => handleSelect(opt.value)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition',
                    isSelected
                      ? 'bg-slate-900 text-white font-medium'
                      : 'text-slate-700 hover:bg-slate-900/[0.06] hover:text-slate-950',
                    opt.disabled && 'pointer-events-none opacity-40',
                  )}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        'flex cursor-pointer select-none items-start justify-between gap-3',
        disabled && 'pointer-events-none opacity-50',
      )}
    >
      {(label || description) && (
        <div className="min-w-0">
          {label && <div className="text-sm font-medium text-slate-800">{label}</div>}
          {description && <div className="mt-0.5 text-xs text-slate-500">{description}</div>}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border transition-colors',
          checked
            ? 'border-slate-900 bg-slate-900'
            : 'border-slate-300 bg-slate-200/80',
        )}
      >
        <span
          className={cn(
            'pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform',
            checked ? 'translate-x-4' : 'translate-x-0.5',
          )}
        />
      </button>
    </label>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/25 p-4 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          'glass-elevated relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-3xl',
          maxWidth,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200/70 px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

export function CopyButton({
  value,
  label,
  size = 'sm',
  variant = 'secondary',
}: {
  value: string;
  label?: string;
  size?: 'xs' | 'sm';
  variant?: 'secondary' | 'ghost';
}) {
  const { t } = useI18n();
  const [copied, setCopied] = React.useState(false);
  const displayLabel = label === undefined ? t('Copy') : label;
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };
  return (
    <Button variant={variant} size={size} onClick={handleCopy}>
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
      {displayLabel && <span>{copied ? t('Copied') : displayLabel}</span>}
    </Button>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="glass-subtle flex flex-col items-center justify-center rounded-3xl px-6 py-14 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/90 bg-white/75 text-slate-600 shadow-xs">
        <Icon className="h-5 w-5" />
      </div>
      <h4 className="text-sm font-semibold text-slate-800">{title}</h4>
      <p className="mt-1 max-w-sm text-xs text-slate-500">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
