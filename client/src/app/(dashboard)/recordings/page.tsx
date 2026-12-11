import { redirect } from 'next/navigation';

/** Recordings are files in Drive; a single one opens at /recordings/[id]. */
export default function RecordingsIndex() {
  redirect('/drive');
}
