/** Signing in by email: the form that asks for a Sign-in Link. */
import { signInLinkRequest } from "@haku/contract/sign-in-links";
import { TooManyRequestsError } from "@haku/sdk/errors";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { FieldError } from "@haku/ui/components/field";
import { useMutation } from "@tanstack/react-query";
import { Schema } from "effect";
import { type SubmitEvent, useRef, useState } from "react";

import { management } from "../api";
import { TextField } from "../setup/fields";

const isAddress = Schema.is(signInLinkRequest.fields.email);
const canCarry = Schema.is(signInLinkRequest.fields.returnTo);

/**
 * Asks for an emailed link, which leads to `returnTo`. The API emails only a User and does not
 * say whether it did, so neither does the form. `email` is the address to start with.
 */
export function EmailSignIn({
  email = "",
  returnTo,
}: {
  readonly email: string | undefined;
  readonly returnTo: string;
}) {
  const [address, setAddress] = useState(email);
  const [refused, setRefused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const link = useMutation({
    mutationFn: (to: string) =>
      management().signInLinks.request({
        // A path too long for a link is left out, and the link leads to the home page.
        payload: { email: to, ...(returnTo !== "/" && canCarry(returnTo) ? { returnTo } : {}) },
      }),
  });
  return (
    <form
      noValidate
      aria-label="Sign in by email"
      className="flex flex-col gap-4"
      onSubmit={(event: SubmitEvent) => {
        event.preventDefault();
        if (link.isPending) {
          return;
        }
        const valid = isAddress(address);
        setRefused(!valid);
        if (valid) {
          link.mutate(address);
        } else {
          link.reset();
          input.current?.focus();
        }
      }}
    >
      <TextField
        ref={input}
        label="Email"
        type="email"
        autoComplete="email"
        value={address}
        error={refused ? "Enter a full email address, such as ada@example.com." : undefined}
        onChange={setAddress}
      />
      <Button type="submit" className="self-start" focusableWhenDisabled disabled={link.isPending}>
        Email me a link
      </Button>
      {link.isSuccess && (
        <Alert variant="info">
          <AlertTitle>Check your email</AlertTitle>
          <AlertDescription>
            If {link.variables} can sign in here, a link is on its way. It works once, for 10
            minutes.
          </AlertDescription>
        </Alert>
      )}
      {link.isError && (
        <FieldError>
          {link.error instanceof TooManyRequestsError
            ? "Too many links were asked for. Use one you already have, or try again in an hour."
            : "Haku did not answer. Try again."}
        </FieldError>
      )}
    </form>
  );
}
