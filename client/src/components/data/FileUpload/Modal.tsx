import React from 'react';
import { useTranslations } from 'next-intl';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import UploadDragger from './Dragger';
import { IFileUpload } from './types';

interface UploadModalProps {
    isOpen: boolean;
    onClose: () => void;
    onUpload: (fileData?: IFileUpload) => void;
    validFileTypes?: string[];
    projectId?: string | number;
}

const UploadModal: React.FC<UploadModalProps> = ({
    isOpen,
    onClose,
    onUpload,
    validFileTypes = [],
    projectId,
}) => {
    const t = useTranslations('file_upload');

    const handleUploadSuccess = (response?: IFileUpload): void => {
        onUpload(response);
        onClose();
    };

    return (
        <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{t('modal_title')}</DialogTitle>
                </DialogHeader>
                <UploadDragger
                    onUpload={handleUploadSuccess}
                    validFileTypes={validFileTypes}
                    projectId={projectId}
                />
            </DialogContent>
        </Dialog>
    );
};

export default UploadModal;
