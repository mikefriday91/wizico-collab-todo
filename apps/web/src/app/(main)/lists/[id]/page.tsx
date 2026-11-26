'use client';

import { useParams } from 'next/navigation';
import { ListBoard } from '@/components/ListBoard';
import { RequireAuth } from '@/components/RequireAuth';

export default function ListPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <RequireAuth>
      <ListBoard listId={id} />
    </RequireAuth>
  );
}
