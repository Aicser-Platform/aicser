import { redirect } from 'next/navigation';

/** Approval requests wait in My work; a single one opens at /approvals/[id]. */
export default function ApprovalsIndex() {
  redirect('/my-work?tab=needs');
}
