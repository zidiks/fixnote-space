import { Dialog as Primitive } from 'radix-ui'
import type * as React from 'react'
import { cn } from '../lib/utils'

export const Dialog = Primitive.Root
export const DialogTrigger = Primitive.Trigger
export const DialogClose = Primitive.Close
export const DialogTitle = Primitive.Title
export const DialogDescription = Primitive.Description

/** A dialog with room around its content (p-6); layouts of their own pass `p-0`. */
export function DialogContent({
  fullScreen = false,
  className,
  children,
  ...props
}: React.ComponentProps<typeof Primitive.Content> & { fullScreen?: boolean }) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="fixed inset-0 z-50 bg-scrim data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 duration-[var(--duration-spring-fast)] ease-[var(--ease-apple)]" />
      <Primitive.Content
        className={cn(
          'fixed z-50 overflow-x-hidden overflow-y-auto text-popover-foreground outline-none',
          fullScreen
            ? 'inset-0 h-dvh w-full'
            : 'top-[18%] left-1/2 max-h-[calc(82dvh-1rem)] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 rounded-lg border bg-popover p-6 shadow-float data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.96] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.97] duration-[var(--duration-spring)] ease-[var(--ease-apple)]',
          className,
        )}
        {...props}
      >
        {children}
      </Primitive.Content>
    </Primitive.Portal>
  )
}
