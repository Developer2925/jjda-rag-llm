import { useState, type ReactNode } from "react";
import { Alert, AlertDialog, Button, Description, Form, Label, ListBox } from "@heroui/react";
import { Plus } from "@phosphor-icons/react";
import { t, type Lang } from "../i18n";
import { Scroll } from "./Scroll";

type Entry = { id: string; name: string };

type Props = {
  lang: Lang;
  title: string;
  heading: string;
  items: Entry[];
  selectedId: string | null;
  isNew: boolean;
  emptyText: string;
  deleteTitle: string;
  error: string | null;
  saving: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onSave: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  children: ReactNode;
};

/** List on the left, form on the right. Shared by Skills and Agents. */
export function StudioPage(p: Props) {
  const [confirming, setConfirming] = useState(false);
  const hasForm = p.isNew || p.selectedId !== null;

  return (
    <div className="flex h-full min-w-0 flex-1 bg-[var(--background)]">
      <section
        aria-label={p.title}
        className="flex w-[320px] shrink-0 flex-col border-r px-4 py-6"
        style={{ borderColor: "var(--separator)" }}
      >
        <div className="flex items-center justify-between gap-2 px-1">
          <h1 className="font-serif text-[34px] font-medium leading-none">{p.title}</h1>
          <Button size="sm" variant="outline" onPress={p.onNew}>
            <Plus size={16} />
            {t(p.lang, "new")}
          </Button>
        </div>
        {p.items.length === 0 ? (
          <p className="mt-6 px-1 text-[13px] text-[var(--muted)]">{p.emptyText}</p>
        ) : (
          <ListBox
            aria-label={p.title}
            className="mt-5"
            selectionMode="single"
            disallowEmptySelection
            selectedKeys={new Set(p.selectedId && !p.isNew ? [p.selectedId] : [])}
            onSelectionChange={(keys) => {
              const first = keys === "all" ? null : [...keys][0];
              if (first != null) p.onSelect(String(first));
            }}
          >
            {p.items.map((item) => (
              <ListBox.Item key={item.id} id={item.id} textValue={item.name}>
                <div className="flex flex-col">
                  <Label>{item.name}</Label>
                  <Description>{item.id}</Description>
                </div>
              </ListBox.Item>
            ))}
          </ListBox>
        )}
      </section>

      <Scroll as="main" wrapperClassName="min-w-0 flex-1" className="px-10 py-8">
        {hasForm ? (
          <Form
            className="mx-auto flex max-w-[800px] flex-col gap-6"
            validationBehavior="aria"
            onSubmit={(e) => {
              e.preventDefault();
              p.onSave();
            }}
          >
            <div className="flex items-center justify-between gap-4">
              <h2 className="truncate font-serif text-[34px] font-medium leading-[1.1]">
                {p.heading}
              </h2>
              <div className="flex shrink-0 items-center gap-2">
                {p.isNew ? null : (
                  <>
                    <Button variant="ghost" className="text-[var(--danger)]" onPress={() => setConfirming(true)}>
                      {t(p.lang, "delete")}
                    </Button>
                    <Button variant="outline" onPress={p.onDuplicate}>
                      {t(p.lang, "duplicate")}
                    </Button>
                  </>
                )}
                <Button type="submit" variant="primary" isDisabled={p.saving}>
                  {t(p.lang, "save")}
                </Button>
              </div>
            </div>

            {p.error ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>{t(p.lang, "failTitle")}</Alert.Title>
                  <Alert.Description>{p.error}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : null}

            {p.children}
          </Form>
        ) : (
          <p className="mt-10 text-center text-[14px] text-[var(--muted)]">{t(p.lang, "selectItem")}</p>
        )}
      </Scroll>

      <AlertDialog.Backdrop isOpen={confirming} onOpenChange={setConfirming}>
        <AlertDialog.Container>
          <AlertDialog.Dialog className="sm:max-w-[420px]">
            <AlertDialog.CloseTrigger />
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{p.deleteTitle}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>{t(p.lang, "deleteItemBody")}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                {t(p.lang, "cancel")}
              </Button>
              <Button
                variant="danger"
                onPress={() => {
                  setConfirming(false);
                  p.onDelete();
                }}
              >
                {t(p.lang, "delete")}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </div>
  );
}
