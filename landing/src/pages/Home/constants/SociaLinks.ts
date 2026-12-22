import IconDiscord from "img/social/ic_discord_new.svg?react";
import IconGithub from "img/social/ic_github_new.svg?react";
import IconSubstack from "img/social/ic_substack_new.svg?react";
import IconTelegram from "img/social/ic_telegram_new.svg?react";
import IconX from "img/social/ic_x_new.svg?react";

export const SOCIAL_MAP = {
  Discord: {
    link: "https://discord.gg/H5PeQru3Aa",
    name: "Discord",
    IconComponent: IconDiscord,
  },
  Telegram: {
    link: "https://t.me/+ddSaSkmqzANkNThl",
    name: "Telegram",
    IconComponent: IconTelegram,
  },
  Substack: {
    link: "https://gmxio.substack.com/",
    name: "Substack",
    IconComponent: IconSubstack,
  },
  Github: {
    link: "https://github.com/gmx-io",
    name: "GitHub",
    IconComponent: IconGithub,
  },
  X: {
    link: "https://x.com/GMX_IO",
    name: "X",
    IconComponent: IconX,
  },
} as const;

export const SOCIAL_LINKS = Object.values(SOCIAL_MAP);
