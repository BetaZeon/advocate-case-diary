'use client';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/components/app/states';
import { EmailContactsSection } from '@/components/app/email-contacts';

/** /email/contacts/ — "My contacts": addresses offered for every company (e.g. the office copy). */
export default function MyContactsPage() {
  return (
    <div className="flex flex-col gap-2">
      <Link href="/email/" className="inline-flex min-h-11 items-center gap-2 self-start text-base font-semibold text-primary hover:underline">
        <ArrowLeft className="size-5" aria-hidden /> Back to reminders
      </Link>
      <PageHeader
        title="My contacts"
        description="Addresses offered for every company, such as your own office or a colleague. Each company’s own people are saved on the company’s page."
      />
      <EmailContactsSection companyId={null} title="My contacts" description="" bare />
    </div>
  );
}
