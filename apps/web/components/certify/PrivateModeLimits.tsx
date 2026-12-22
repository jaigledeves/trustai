import { certifyDictionary } from "../../dictionaries/es/certify";

/** What a private certification cannot do (ADR-017): shown before choosing it and before confirming. */
export function PrivateModeLimits({ id }: { id?: string }) {
  return (
    <ul id={id} className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground text-pretty">
      {certifyDictionary.privateMode.limits.map((limit) => (
        <li key={limit}>{limit}</li>
      ))}
    </ul>
  );
}
