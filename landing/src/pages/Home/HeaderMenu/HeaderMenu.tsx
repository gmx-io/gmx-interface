import { Trans, t } from "@lingui/macro";
import cx from "classnames";
import { SOCIAL_LINKS } from "landing/pages/Home/constants/SociaLinks";
import { useMemo, useState } from "react";

import IcBurger from "img/ic_burger_menu.svg?react";
import IcCross from "img/ic_cross.svg?react";
import IcGmxHeader from "img/ic_gmx_header.svg?react";

import { RedirectChainIds, useGoToTrade } from "../hooks/useGoToTrade";

export function HeaderMenu() {
  const goToTradeArbitrum = useGoToTrade({
    buttonPosition: "MenuButton",
    chainId: RedirectChainIds.Arbitum,
  });
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const toggleMenu = () => {
    setIsMenuOpen(!isMenuOpen);
  };
  const headerLinks = useHeaderLinks();

  return (
    <div
      data-landing-header
      className={cx("fixed left-0 top-0 z-30 flex w-full flex-col bg-slate-900 text-white", {
        "h-screen": isMenuOpen,
      })}
    >
      <div className="flex w-full items-center justify-center px-16 py-12 sm:px-40 sm:py-16">
        <div className="flex w-[1200px] items-center justify-between">
          <a href="/" aria-label="GMX">
            <IcGmxHeader className="h-20 sm:h-24" />
          </a>
          <div className="flex items-center gap-8 sm:gap-12">
            <div className="leading-body-sm mr-36 hidden flex-row gap-22 text-14 font-medium -tracking-[0.448px] sm:flex">
              {headerLinks.map((link) => (
                <a
                  href={link.href}
                  className="duration-180 px-6 py-8 transition-colors hover:text-white/80 active:text-white/60"
                  key={link.label}
                >
                  {link.label}
                </a>
              ))}
            </div>
            {!isMenuOpen && (
              <button className="btn-landing rounded-8 px-16 py-10 text-14 leading-[16px]" onClick={goToTradeArbitrum}>
                <Trans>Open app</Trans>
              </button>
            )}
            <button
              className={cx("flex size-36 rounded-8 text-white sm:hidden", {
                "bg-slate-700": isMenuOpen,
              })}
              onClick={toggleMenu}
            >
              {!isMenuOpen && <IcBurger className="m-auto size-24" />}
              {isMenuOpen && <IcCross className="m-auto size-12" />}
            </button>
          </div>
        </div>
      </div>
      {isMenuOpen && (
        <div className="flex h-full w-full flex-col px-16 pb-20 pt-8">
          <div className="mb-32 flex flex-col text-14">
            {headerLinks.map((link) => (
              <a href={link.href} key={link.label} className="border-t-1/2 border-slate-600 py-12 last:border-b-1/2">
                {link.label}
              </a>
            ))}
          </div>
          <button className="btn-landing w-full rounded-8 px-16 py-10 text-14" onClick={goToTradeArbitrum}>
            <Trans>Open app</Trans>
          </button>
          <div className="mt-auto flex w-full flex-col items-center gap-20 text-12 text-slate-500">
            <p>
              <Trans>Driven by our community</Trans>
            </p>
            <div className="flex flex-row gap-20">
              {SOCIAL_LINKS.map((link) => (
                <a key={link.name} href={link.link} target="_blank" rel="noopener noreferrer" aria-label={link.name}>
                  <link.IconComponent className="size-20" />
                </a>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function useHeaderLinks() {
  return useMemo(() => {
    return [
      {
        label: t`VIP`,
        href: "/trader-affiliate-program",
      },
      {
        label: t`Builders`,
        href: "/builders",
      },
      {
        label: t`Protocol`,
        href: "https://github.com/gmx-io",
      },
      {
        label: t`Governance`,
        href: "https://gov.gmx.io/",
      },
      {
        label: t`Voting`,
        href: "https://snapshot.org/#/gmx.eth",
      },
      {
        label: t`Docs`,
        href: "https://docs.gmx.io/",
      },
    ];
  }, []);
}
