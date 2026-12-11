import { redirect } from 'next/navigation';

/** A source is prepared on its own page in Connections (its Prepare tab): one home per connection. */
export default async function SourcePrepRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/data/sources/${encodeURIComponent(id)}?tab=prepare`);
}
