/**
 * Hands the finished reminder to the phone's email app (Gmail). The app never sends mail itself.
 *
 * With an email app installed, expo-mail-composer opens a draft with To / CC / BCC / subject / body AND the WS files
 * attached. Without one (MailComposer not available) it falls back to a mailto: link, and the compose screen offers
 * "Save WS files to Downloads" so the files can be attached by hand.
 */
import * as MailComposer from 'expo-mail-composer';
import { Linking } from 'react-native';
import { getEngine } from '@/engine';
import { toUri } from '@/engine/paths';
import { buildMailtoUrl } from './api';
import type { Recipients } from './recipients';

export interface OpenEmailInput extends Recipients {
  subject: string;
  body: string;
  /** Documents to attach (the draft's WS files). */
  attachmentIds?: string[];
}

export interface OpenEmailResult {
  /** Whether the files were attached automatically (false with the mailto fallback). */
  attached: boolean;
}

/** True when an email app can take a draft with attachments. */
export async function canAttachAutomatically(): Promise<boolean> {
  try {
    return await MailComposer.isAvailableAsync();
  } catch {
    return false;
  }
}

export async function openEmail(input: OpenEmailInput): Promise<OpenEmailResult> {
  if (await canAttachAutomatically()) {
    const engine = getEngine();
    const attachments: string[] = [];
    for (const id of input.attachmentIds ?? []) {
      const f = await engine.getDocumentFile(id);
      attachments.push(toUri(f.path));
    }
    await MailComposer.composeAsync({
      recipients: input.to,
      ccRecipients: input.cc,
      bccRecipients: input.bcc,
      subject: input.subject,
      body: input.body,
      isHtml: false,
      attachments,
    });
    return { attached: attachments.length > 0 };
  }
  const url = buildMailtoUrl({ to: input.to, cc: input.cc, bcc: input.bcc, subject: input.subject, body: input.body });
  try {
    await Linking.openURL(url);
  } catch {
    throw new Error('No email app was found on this phone. Install Gmail from the Play Store and try again.');
  }
  return { attached: false };
}
