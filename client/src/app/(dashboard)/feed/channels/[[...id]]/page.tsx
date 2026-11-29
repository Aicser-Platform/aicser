import { redirect } from 'next/navigation';

/** Channels moved into Ask; links made before keep working. */
export default async function OldChannelsRoute({ params, searchParams }: {
  params: Promise<{ id?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === 'string') query.set(k, v);
  const qs = query.toString();
  redirect(`/chat/channels${id?.length ? `/${id.join('/')}` : ''}${qs ? `?${qs}` : ''}`);
}
