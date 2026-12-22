import {type ComponentProps, useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";

import {ReviewPreview, showsHtmlPage} from "./review-preview.tsx";

/** How long an update may keep the page before it on screen, for one that never finishes loading. */
const drawMilliseconds = 3_000;

type PreviewProps = Omit<ComponentProps<typeof ReviewPreview>, "onDrawn">;

interface LoadedPreview {
  readonly pageId: number;
  readonly preview: PreviewProps;
}

const ignore = (): void => undefined;

/**
 * The preview, without a blank moment when an update replaces its page: the
 * page before it stays on top, unable to act, until the new one is drawn.
 */
export function UpdatingPreview({pageId, replacing, ...preview}: PreviewProps & {
  /** Changes whenever the preview must load again. */
  readonly pageId: number;
  /** Whether this page replaces the one before it as an update. */
  readonly replacing: boolean;
}) {
  const [shown, setShown] = useState<{
    readonly outgoing: LoadedPreview | null;
    readonly pageId: number;
  }>({outgoing: null, pageId});
  const last = useRef<LoadedPreview>({pageId, preview});
  if (shown.pageId !== pageId) {
    // A page that was itself still loading has nothing to keep on screen.
    setShown({outgoing: replacing ? shown.outgoing ?? last.current : null, pageId});
  }
  useLayoutEffect(() => {
    last.current = {pageId, preview};
  });

  const finish = useCallback((): void => {
    setShown((current) => current.outgoing === null ? current : {...current, outgoing: null});
  }, []);
  const waiting = shown.outgoing !== null;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(finish, drawMilliseconds);
    return () => clearTimeout(timer);
  }, [finish, pageId, waiting]);

  // Only an HTML page reports that it is drawn, so any other file shows at once.
  const reports = preview.version === null || showsHtmlPage(preview.version, preview.selectedPath);
  const outgoing = reports ? shown.outgoing : null;
  // The outgoing page comes first and keeps its key: moving its frame would reload it.
  return (
    <>
      {outgoing === null ? null : (
        <div className="as-preview-layer" data-outgoing="true" inert key={outgoing.pageId}>
          <ReviewPreview
            {...outgoing.preview}
            onDrawn={ignore}
            onPageRequest={undefined}
            onSelectAnnotation={ignore}
            onUnanchoredChange={ignore}
            readOnly
          />
        </div>
      )}
      <div className="as-preview-layer" key={pageId}>
        <ReviewPreview {...preview} onDrawn={finish} />
      </div>
    </>
  );
}
