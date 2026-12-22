import {Button} from "@/components/ui/button";
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from "@/components/ui/dialog";

/** Ask once per person and artifact. Closing the dialog any other way means no. */
export function PageSaveDialog({onAnswer, open}: {
  readonly onAnswer: (allowed: boolean) => void;
  readonly open: boolean;
}) {
  return (
    <Dialog onOpenChange={(next) => { if (!next) onAnswer(false); }} open={open}>
      <DialogContent className="as-management-dialog">
        <DialogHeader>
          <DialogTitle>Let this page save changes to this artifact as you?</DialogTitle>
          <DialogDescription>
            Each save publishes a new version under your name. The page can change only its own saved data.
            You can turn this off in Review, under Details.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => onAnswer(false)} type="button" variant="outline">Not now</Button>
          <Button onClick={() => onAnswer(true)} type="button">Allow saving</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
