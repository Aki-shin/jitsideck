import type { ScheduledMeetingDTO } from '@jitsideck/shared';

function formatIcsDateUtc(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    d.getUTCFullYear().toString() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    'T' +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    'Z'
  );
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function buildMeetingIcs(meeting: ScheduledMeetingDTO, joinUrl: string): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//JitsiDeck//Self-Hosted Jitsi Call Manager//RU',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${meeting.id}@jitsideck`,
    `DTSTAMP:${formatIcsDateUtc(new Date().toISOString())}`,
    `DTSTART:${formatIcsDateUtc(meeting.startsAt)}`,
    `DTEND:${formatIcsDateUtc(meeting.endsAt)}`,
    `SUMMARY:${escapeIcsText(meeting.title)}`,
    `LOCATION:${escapeIcsText(joinUrl)}`,
    `URL:${joinUrl}`,
    `DESCRIPTION:${escapeIcsText(
      `${meeting.description ? meeting.description + '\n\n' : ''}Join link: ${joinUrl}\nRoom: ${meeting.roomName ?? meeting.roomSlug ?? ''}`,
    )}`,
  ];

  if (meeting.recurrence && meeting.recurrence !== 'NONE') {
    lines.push(`RRULE:FREQ=${meeting.recurrence}`);
  }

  for (const email of meeting.invitees) {
    if (email.includes('@')) {
      lines.push(`ATTENDEE;RSVP=TRUE:mailto:${email.trim()}`);
    }
  }

  lines.push(
    'BEGIN:VALARM',
    'TRIGGER:-PT10M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`Call starts in 10 minutes: ${meeting.title}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  );

  return lines.join('\r\n') + '\r\n';
}
