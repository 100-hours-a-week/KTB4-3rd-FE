import { Dialog } from '@/shared/ui/dialog';

type PostNotFoundDialogProps = {
  onOpenChange: (open: boolean) => void;
  open: boolean;
};

export function PostNotFoundDialog({ onOpenChange, open }: PostNotFoundDialogProps) {
  return (
    <Dialog
      onOpenChange={onOpenChange}
      open={open}
      showCloseButton={false}
      title="존재하지 않는 게시글입니다"
    />
  );
}
