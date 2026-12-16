import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, AlertDialog, Button, Description, Dropdown, Form, Label, ListBox } from "@heroui/react";
import { CaretLeft, DotsThree, Plus } from "@phosphor-icons/react";
import { t, type Lang } from "../i18n";
import { Scroll } from "./Scroll";
import { NARROW, useMedia } from "../useMedia";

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
  /** Phone: leave the detail screen and show the list again. */
  onBack: () => void;
  onNew: () => void;
  /** Extra buttons beside New (Skills: install from GitHub). */
  listActions?: ReactNode;
  onSave: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  children: ReactNode;
};

/** List on the left, form on the right. Shared by Skills and Agents. */
export function StudioPage(p: Props) {
  const [confirming, setConfirming] = useState(false);
  const hasForm = p.isNew || p.selectedId !== null;
  const narrow = useMedia(NARROW);

  // Under lg the list and the detail are two screens. Opening the detail adds one history entry,
  // so the browser or phone Back button returns to the list instead of leaving the page.
  const pushed = useRef(false);
  const { onBack } = p;
  useEffect(() => {
    if (!narrow) {
      pushed.current = false;
      return;
    }
    if (hasForm && !pushed.current) {
      window.history.pushState({ jjdaStudio: true }, "");
      pushed.current = true;
    } else if (!hasForm && pushed.current) {
      pushed.current = false;
      if (window.history.state?.jjdaStudio) window.history.back();
    }
  }, [narrow, hasForm]);
  useEffect(() => {
    const onPop = () => {
      if (!pushed.current) return;
      pushed.current = false;
      onBack();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [onBack]);
  const goBack = () => (pushed.current ? window.history.back() : onBack());

  return (
    <div className="flex h-full min-w-0 flex-1 bg-[var(--background)]">
      <section
        aria-label={p.title}
        className={`${hasForm ? "hidden lg:flex" : "flex"} w-full flex-col px-5 py-4 lg:w-[320px] lg:shrink-0 lg:border-r lg:px-4 lg:py-6`}
        style={{ borderColor: "var(--separator)" }}
      >
        <div className="flex items-center justify-between gap-2 px-1">
          <h1 className="font-serif text-[34px] font-medium leading-none">{p.title}</h1>
          <div className="flex items-center gap-2">
            {p.listActions}
            <Button size="sm" variant="outline" className="h-11 lg:h-8" onPress={p.onNew}>
              <Plus size={16} />
              {t(p.lang, "new")}
            </Button>
          </div>
        </div>
        {p.items.length === 0 ? (
          <p className="mt-6 px-1 text-[13px] text-[var(--muted)]">{p.emptyText}</p>
        ) : (
          <ListBox
            aria-label={p.title}
            className="mt-5 rounded-2xl border border-[var(--separator)] bg-[var(--surface)] lg:rounded-none lg:border-0 lg:bg-transparent"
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

      <div className={`${hasForm ? "flex" : "hidden lg:flex"} min-h-0 min-w-0 flex-1 flex-col`}>
      <div className="flex items-center justify-between px-2 py-1.5 lg:hidden">
        <Button variant="ghost" className="h-11 gap-1 pl-1 pr-3 text-[15px]" onPress={goBack}>
          <CaretLeft size={22} />
          {p.title}
        </Button>
        {p.isNew ? null : (
          <Dropdown>
            <Button isIconOnly variant="ghost" className="size-11" aria-label={t(p.lang, "moreActions")}>
              <DotsThree size={24} weight="bold" />
            </Button>
            <Dropdown.Popover placement="bottom end">
              <Dropdown.Menu
                onAction={(key) => {
                  if (key === "duplicate") p.onDuplicate();
                  if (key === "delete") setConfirming(true);
                }}
              >
                <Dropdown.Item id="duplicate" textValue={t(p.lang, "duplicate")}>
                  <Label>{t(p.lang, "duplicate")}</Label>
                </Dropdown.Item>
                <Dropdown.Item id="delete" textValue={t(p.lang, "delete")} variant="danger">
                  <Label>{t(p.lang, "delete")}</Label>
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        )}
      </div>
      <Scroll as="main" wrapperClassName="min-h-0 min-w-0 flex-1" className="px-5 py-4 lg:px-10 lg:py-8">
        {hasForm ? (
          <Form
            id="studio-form"
            className="mx-auto flex max-w-[800px] flex-col gap-6"
            validationBehavior="aria"
            onSubmit={(e) => {
              e.preventDefault();
              p.onSave();
            }}
          >
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-serif text-[28px] font-medium leading-[1.15] lg:truncate lg:text-[34px] lg:leading-[1.1]">
                {p.heading}
              </h2>
              <div className="hidden shrink-0 items-center gap-2 lg:flex">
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
      {hasForm ? (
        <div
          className="border-t px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 lg:hidden"
          style={{ borderColor: "var(--separator)" }}
        >
          <Button type="submit" form="studio-form" variant="primary" className="h-12 w-full" isDisabled={p.saving}>
            {t(p.lang, "save")}
          </Button>
        </div>
      ) : null}
      </div>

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
