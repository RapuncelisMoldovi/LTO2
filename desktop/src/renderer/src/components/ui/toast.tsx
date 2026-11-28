"use client"

import * as React from "react"
import { Toast as ToastPrimitive } from "@base-ui/react/toast"
import { CircleCheck, Info, Loader2, OctagonX, TriangleAlert, X } from "lucide-react"
import { cn } from "cn"

import { Alert, AlertAction } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { overlayContainer } from "./overlay-container"

const toast = ToastPrimitive.createToastManager()

function ToastProvider({ ...props }: ToastPrimitive.Provider.Props) {
  return <ToastPrimitive.Provider {...props} />
}

function ToastPortal({ ...props }: ToastPrimitive.Portal.Props) {
  return <ToastPrimitive.Portal data-slot="toast-portal" {...props} />
}

function ToastViewport({ className, ...props }: ToastPrimitive.Viewport.Props) {
  return (
    <ToastPrimitive.Viewport
      data-slot="toast-viewport"
      className={cn(
        "pointer-events-none fixed inset-x-0 top-12 bottom-auto z-[100] mx-auto flex w-[min(36rem,calc(100vw-2rem))] max-w-none flex-col gap-2 outline-none sm:right-0 sm:left-0 sm:mx-auto sm:w-[min(36rem,calc(100vw-2rem))]",
        className
      )}
      {...props}
    />
  )
}

function Toast({ className, ...props }: ToastPrimitive.Root.Props) {
  return (
    <ToastPrimitive.Root
      data-slot="toast"
      className={cn(
        "group/toast pointer-events-auto relative! w-full rounded-2xl border bg-popover text-popover-foreground shadow-lg outline-none select-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "data-starting-style:animate-in data-starting-style:fade-in-0 data-starting-style:slide-in-from-top-2 data-ending-style:animate-out data-ending-style:fade-out-0 data-ending-style:slide-out-to-top-2",
        className
      )}
      {...props}
    />
  )
}

function ToastContent({ className, ...props }: ToastPrimitive.Content.Props) {
  return (
    <ToastPrimitive.Content
      data-slot="toast-content"
      className={cn("h-full p-0", className)}
      {...props}
    />
  )
}

function ToastTitle({ className, ...props }: ToastPrimitive.Title.Props) {
  return (
    <ToastPrimitive.Title
      data-slot="toast-title"
      className={cn("text-sm font-medium", className)}
      {...props}
    />
  )
}

function ToastDescription({
  className,
  ...props
}: ToastPrimitive.Description.Props) {
  return (
    <ToastPrimitive.Description
      data-slot="toast-description"
      className={cn("text-sm whitespace-pre-line text-muted-foreground", className)}
      {...props}
    />
  )
}

function ToastAction({
  className,
  render = <Button variant="outline" size="sm" />,
  ...props
}: ToastPrimitive.Action.Props) {
  return (
    <ToastPrimitive.Action
      data-slot="toast-action"
      render={render}
      className={cn("shrink-0", className)}
      {...props}
    />
  )
}

function ToastClose({
  className,
  children,
  render = <Button variant="ghost" size="icon-sm" />,
  ...props
}: ToastPrimitive.Close.Props) {
  return (
    <ToastPrimitive.Close
      data-slot="toast-close"
      aria-label="Закрыть сообщение"
      render={render}
      className={cn(
        "relative shrink-0 text-muted-foreground after:absolute after:-inset-2 after:content-[''] hover:text-foreground",
        className
      )}
      {...props}
    >
      {children ?? <X aria-hidden="true" />}
    </ToastPrimitive.Close>
  )
}

function ToastIcon({ type }: { type: string | undefined }) {
  if (type === "success") {
    return <CircleCheck className="text-green-600 dark:text-green-400" aria-hidden="true" />
  }
  if (type === "info") {
    return <Info aria-hidden="true" />
  }
  if (type === "warning") {
    return <TriangleAlert aria-hidden="true" />
  }
  if (type === "error") {
    return <OctagonX className="text-destructive" aria-hidden="true" />
  }
  if (type === "loading") {
    return <Loader2 className="animate-spin" aria-hidden="true" />
  }
  return null
}

function ToastList() {
  const { toasts } = ToastPrimitive.useToastManager()

  return toasts.map((toastItem) => (
    <Toast key={toastItem.id} toast={toastItem}>
      <ToastContent>
        <Alert
          variant={toastItem.type === "error" ? "destructive" : "default"}
          className={cn(
            "border-0",
            toastItem.type === "success" && "[&_[data-slot=toast-title]]:text-green-600 dark:[&_[data-slot=toast-title]]:text-green-400",
          )}
        >
          <ToastIcon type={toastItem.type} />
          <div className="min-w-0">
            <ToastTitle />
            <ToastDescription />
          </div>
          <ToastAction />
          <AlertAction>
            <ToastClose />
          </AlertAction>
        </Alert>
      </ToastContent>
    </Toast>
  ))
}

function Toaster({
  children,
  toastManager = toast,
  ...props
}: ToastPrimitive.Provider.Props) {
  return (
    <ToastProvider toastManager={toastManager} {...props}>
      {children}
      <ToastPortal container={overlayContainer()}>
        <ToastViewport>
          <ToastList />
        </ToastViewport>
      </ToastPortal>
    </ToastProvider>
  )
}

const createToastManager = ToastPrimitive.createToastManager
const useToastManager = ToastPrimitive.useToastManager

export {
  Toaster,
  Toast,
  ToastAction,
  ToastClose,
  ToastContent,
  ToastDescription,
  ToastPortal,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  createToastManager,
  toast,
  useToastManager,
}
