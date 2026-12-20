'use client';

import Form from 'next/form';
import type { ComponentProps } from 'react';
import { announceRouteNavigation } from './RouteLink';

type SearchFormProps = Omit<ComponentProps<typeof Form>, 'action'> & { action: string };

export default function RouteSearchForm({ action, onSubmit, ...props }: SearchFormProps) {
  return <Form {...props} action={action} onSubmit={event => {
    onSubmit?.(event);
    if (event.defaultPrevented) return;
    const target = new URL(action, window.location.href);
    const query = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === 'string') query.append(key, value);
    }
    target.search = query.toString();
    announceRouteNavigation(target.href);
  }} />;
}
