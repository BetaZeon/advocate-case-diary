'use client';
import { useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import type { EmailContact, RecipientField } from '@cms/shared';
import { useCreateEmailContact } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  FIELD_LABELS,
  contactLabel,
  fieldOf,
  parseAddressList,
  removeRecipient,
  setRecipient,
  toggleRecipient,
  type ContactGroup,
  type Recipients,
} from '@/lib/email-recipients';
import { cn } from '@/lib/utils';

type SaveChoice = 'none' | 'company' | 'mine';

function AddPopover({
  field,
  recipients,
  onChange,
  groups,
  companyId,
  companyName,
}: {
  field: RecipientField;
  recipients: Recipients;
  onChange: (r: Recipients) => void;
  groups: ContactGroup[];
  companyId: string;
  companyName: string;
}) {
  const label = FIELD_LABELS[field];
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [save, setSave] = useState<SaveChoice>('none');
  const [saveField, setSaveField] = useState<RecipientField | 'none'>(field);
  const create = useCreateEmailContact();

  const addTyped = () => {
    const { valid, invalid } = parseAddressList(typed);
    if (valid.length === 0 || invalid.length > 0) {
      setError(invalid.length > 0 ? `“${invalid[0]}” is not an email address. Check it and try again.` : 'Type an email address, like claims@company.com.');
      return;
    }
    let next = recipients;
    for (const e of valid) next = setRecipient(next, e, field);
    onChange(next);
    if (save !== 'none') {
      for (const email of valid) {
        create.mutate(
          {
            email,
            company_id: save === 'company' ? companyId : null,
            default_field: saveField === 'none' ? null : saveField,
          },
          {
            onSuccess: (c: EmailContact) => toast.success(`${c.email} saved to ${save === 'company' ? companyName : 'My contacts'}`),
            onError: (err: Error) => toast.error(err.message),
          },
        );
      }
    }
    setTyped('');
    setError(null);
    setSave('none');
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setError(null);
          setSaveField(field);
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Add ${label}`}>
          <Plus /> Add
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label={`Add to ${label}`}>
        <div className="flex flex-col gap-3">
          {groups.length === 0 ? <p className="px-2 py-1 text-base text-text-secondary">No saved addresses yet. Type one below.</p> : null}
          {groups.map((g) => (
            <div key={g.key}>
              <p className="px-2 pb-1 text-sm font-bold uppercase tracking-wide text-muted-foreground">{g.label}</p>
              <ul className="flex flex-col gap-0.5">
                {g.contacts.map((c) => {
                  const where = fieldOf(recipients, c.email);
                  const checked = where === field;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        onClick={() => onChange(toggleRecipient(recipients, c.email, field))}
                        className={cn(
                          'flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-primary-soft',
                          checked && 'bg-primary-soft',
                        )}
                      >
                        <span
                          className={cn(
                            'flex size-6 shrink-0 items-center justify-center rounded-md border-[1.5px]',
                            checked ? 'border-primary bg-primary text-white' : 'border-border-strong bg-white',
                          )}
                          aria-hidden
                        >
                          {checked ? <Check className="size-4" /> : null}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-base font-semibold leading-snug">{c.name || c.email}</span>
                          <span className="block break-all text-sm text-muted-foreground">
                            {c.name ? c.email : null}
                            {c.name && c.designation ? ' · ' : null}
                            {c.designation}
                          </span>
                        </span>
                        {where && where !== field ? (
                          <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-sm font-semibold text-text-secondary">
                            In {FIELD_LABELS[where]}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <form
            className="flex flex-col gap-2 border-t px-2 pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              addTyped();
            }}
          >
            <label htmlFor={`new-address-${field}`} className="text-sm font-semibold text-text-secondary">
              Type a new address
            </label>
            <div className="flex gap-2">
              <Input
                id={`new-address-${field}`}
                type="email"
                autoComplete="off"
                placeholder="name@company.com"
                value={typed}
                aria-invalid={!!error}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setError(null);
                }}
              />
              <Button type="submit" variant="outline">
                Add
              </Button>
            </div>
            {error ? (
              <p role="alert" className="text-sm font-semibold text-destructive">
                {error}
              </p>
            ) : null}
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label htmlFor={`save-${field}`} className="text-sm font-semibold text-text-secondary">
                  Also save it
                </label>
                <NativeSelect id={`save-${field}`} value={save} onChange={(e) => setSave(e.target.value as SaveChoice)}>
                  <option value="none">Don’t save</option>
                  <option value="company">For {companyName}</option>
                  <option value="mine">In My contacts</option>
                </NativeSelect>
              </div>
              {save !== 'none' ? (
                <div className="flex flex-col gap-1">
                  <label htmlFor={`save-field-${field}`} className="text-sm font-semibold text-text-secondary">
                    Put in by default
                  </label>
                  <NativeSelect id={`save-field-${field}`} value={saveField} onChange={(e) => setSaveField(e.target.value as RecipientField | 'none')}>
                    <option value="to">To</option>
                    <option value="cc">CC</option>
                    <option value="bcc">BCC</option>
                    <option value="none">Don’t pre-select</option>
                  </NativeSelect>
                </div>
              ) : null}
            </div>
          </form>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** One "To / CC / BCC" row: removable chips + an "Add" popover. */
export function RecipientFieldRow({
  field,
  recipients,
  onChange,
  groups,
  contacts,
  companyId,
  companyName,
}: {
  field: RecipientField;
  recipients: Recipients;
  onChange: (r: Recipients) => void;
  groups: ContactGroup[];
  contacts: readonly EmailContact[];
  companyId: string;
  companyName: string;
}) {
  const label = FIELD_LABELS[field];
  const list = recipients[field];
  return (
    <div className="flex flex-col gap-2 border-b py-3 last:border-b-0 sm:flex-row sm:items-start sm:gap-4" data-testid={`recipients-${field}`}>
      <span className="w-12 shrink-0 pt-2 text-base font-bold text-text-secondary">{label}</span>
      <ul className="flex min-h-11 flex-1 flex-wrap items-center gap-2" aria-label={`${label} recipients`}>
        {list.length === 0 ? <li className="text-base text-muted-foreground">{field === 'to' ? 'Nobody yet — add at least one address.' : 'Nobody'}</li> : null}
        {list.map((email) => {
          const l = contactLabel(email, contacts);
          return (
            <li
              key={email}
              data-email={email}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-blue-300 bg-info-soft py-1 pl-3 pr-1 text-base text-blue-900"
            >
              <span className="min-w-0 break-all">
                {l.name ? <span className="font-semibold">{l.name} </span> : null}
                <span className={l.name ? 'text-sm' : 'font-semibold'}>{l.name ? `<${email}>` : email}</span>
              </span>
              <button
                type="button"
                onClick={() => onChange(removeRecipient(recipients, email))}
                aria-label={`Remove ${email} from ${label}`}
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-blue-200"
              >
                <X className="size-4" aria-hidden />
              </button>
            </li>
          );
        })}
        <li>
          <AddPopover field={field} recipients={recipients} onChange={onChange} groups={groups} companyId={companyId} companyName={companyName} />
        </li>
      </ul>
    </div>
  );
}
