import { t } from "@lingui/macro";
import type { MouseEventHandler } from "react";

import discordIcon from "img/privy-discord.svg";
import googleIcon from "img/privy-google.svg";
import xIcon from "img/privy-x.svg";

import "./PrivyEmbeddedWalletButton.scss";

export function PrivyEmbeddedWalletButton({
  method,
  onClick,
}: {
  method: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  let icon: string | undefined;
  let label: string;

  switch (method) {
    case "google":
      icon = googleIcon;
      label = t`Continue with Google`;
      break;
    case "discord":
      icon = discordIcon;
      label = t`Continue with Discord`;
      break;
    case "twitter":
      icon = xIcon;
      label = t`Continue with X`;
      break;
    case "email":
      label = t`Continue with email`;
      break;
    case "passkey":
      label = t`Continue with passkey`;
      break;
    default:
      label = t`Embedded wallet`;
  }

  return (
    <button type="button" className="privy-embedded-wallet-button" onClick={onClick}>
      {icon ? (
        <img className="privy-embedded-wallet-icon" src={icon} alt="" />
      ) : (
        <span className="privy-embedded-wallet-icon privy-embedded-wallet-icon--neutral" aria-hidden="true">
          {method === "email" ? (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="2" y="4" width="20" height="16" rx="2" />
              <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
            </svg>
          ) : method === "passkey" ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M7.864 4.243A7.5 7.5 0 0 1 19.5 10.5c0 2.92-.556 5.709-1.568 8.268M5.742 6.364A7.465 7.465 0 0 0 4.5 10.5a7.464 7.464 0 0 1-1.15 3.993m1.989 3.559A11.209 11.209 0 0 0 8.25 10.5a3.75 3.75 0 1 1 7.5 0c0 .527-.021 1.049-.064 1.565M12 10.5a14.94 14.94 0 0 1-3.6 9.75m6.633-4.596a18.666 18.666 0 0 1-2.485 5.33"
              />
            </svg>
          ) : (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="10" />
              <circle cx="12" cy="10" r="3" />
              <path d="M7 20.662V19a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.662" />
            </svg>
          )}
        </span>
      )}
      <span>{label}</span>
    </button>
  );
}
