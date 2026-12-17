import { createContext, useContext } from "react";

// 2026-12-16 PM feedback 6.9: a share image speaks as the sharer ("62% of my trades were at night"). Read by a friend,
// "your" would point at the viewer. The story itself keeps talking to the trader ("62% of your trades…").
export const MyFormContext = createContext(false);

// lines a word swap would get wrong
const MY_FORM_LINES: Record<string, string> = {
  "Nice! You nailed it": "Nailed it",
  "You came, you looked around.\n2027 is the year to stay.": "I came, I looked around.\n2027 is the year to stay.",
  "You know that you know nothing": "I know that I know nothing",
  "Guesses you got right": "Guesses I got right",
};

export function toMyForm(text: string) {
  return (
    (MY_FORM_LINES[text] ?? text)
      .replace(/\bthan you\b/g, "than me")
      .replace(/\bfor you\b/g, "for me")
      .replace(/\bYou ·/g, "Me ·")
      .replace(/\bYou (?=trade|traded|kept|know)/g, "I ")
      // 2026-12-16 Share back on every card: 03 "a day I traded", 08 "I took the side" / "paid me",
      // 10 "saved me", 13 "was mine!"
      .replace(/\byou (?=took|traded)/g, "I ")
      .replace(/\b(paid|saved) you\b/g, "$1 me")
      .replace(/\byours\b/g, "mine")
      .replace(/\byourself\b/g, "myself")
      .replace(/\bYour\b/g, "My")
      .replace(/\byour\b/g, "my")
  );
}

// every text of a card in the my-form (card data is plain strings, numbers and objects)
export function cardToMyForm<T>(value: T): T {
  if (typeof value === "string") return toMyForm(value) as T;
  if (Array.isArray(value)) return value.map(cardToMyForm) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cardToMyForm(item)])) as T;
  }
  return value;
}

// "You" on the story, "Me" on a share image
export function useYouLabel() {
  return useContext(MyFormContext) ? "Me" : "You";
}
