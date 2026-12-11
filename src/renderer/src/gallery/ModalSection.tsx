import type { ReactElement } from 'react'
import { Power01, Sliders04, XClose } from '../components/icons'
import { Dialog, DialogTrigger, Modal, ModalOverlay } from '../components/ui-v2/application/modals/modal'
import { Button } from '../components/ui-v2/base/buttons/button'
import { FeaturedIcon } from '../components/ui-v2/foundations/featured-icon/featured-icon'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

export function ModalSection(): ReactElement {
  return (
    <GallerySectionCard
      id="modal"
      title="Modal"
      subtitle="components/ui-v2/application/modals/modal.tsx (Untitled CLI). Alert and standard dialogs with live portalled triggers."
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GallerySpecimen label="Alert variant (inline preview)">
          <div className="flex w-full items-center justify-center rounded-xl bg-overlay/70 p-6">
            <div
              role="alertdialog"
              aria-label="Take the show off air?"
              className="w-full max-w-sm rounded-2xl bg-bg-primary p-6 shadow-xl ring-1 ring-secondary_alt ring-inset"
            >
              <div className="flex flex-col gap-4">
                <FeaturedIcon theme="light" color="error" size="lg" icon={Power01} />
                <div className="flex flex-col gap-1">
                  <h3 className="m-0 text-lg font-semibold text-primary">
                    Take the show off air?
                  </h3>
                  <p className="m-0 text-sm text-tertiary">
                    The audience will see black until you go live again. Slides stay where they are.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2">
                  <Button size="lg" color="secondary">
                    Cancel
                  </Button>
                  <Button size="lg" color="primary-destructive">
                    Off air
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </GallerySpecimen>

        <div className="flex flex-col gap-5">
          <GallerySpecimen label="Standard dialog with close (inline preview)">
            <div className="flex w-full items-center justify-center rounded-xl bg-overlay/70 p-6">
              <div
                role="dialog"
                aria-label="Reset layout?"
                className="w-full max-w-sm rounded-2xl bg-bg-primary p-6 shadow-xl ring-1 ring-secondary_alt ring-inset"
              >
                <div className="flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <FeaturedIcon theme="light" color="brand" size="lg" icon={Sliders04} />
                    <Button size="xs" color="tertiary" iconLeading={XClose} aria-label="Close" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <h3 className="m-0 text-lg font-semibold text-primary">Reset layout?</h3>
                    <p className="m-0 text-sm text-tertiary">
                      Restore the default panel arrangement for this console window.
                    </p>
                  </div>
                  <div className="flex justify-end gap-3 pt-2">
                    <Button size="md" color="secondary">
                      Cancel
                    </Button>
                    <Button size="md" color="primary">
                      Reset
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="Live portalled triggers">
            <div className="flex flex-wrap items-center gap-3">
              <DialogTrigger>
                <Button size="md" color="secondary" iconLeading={Power01}>
                  Open alert modal
                </Button>
                <ModalOverlay isDismissable>
                  <Modal className="max-w-sm">
                    <Dialog role="alertdialog" className="p-6">
                      {({ close }) => (
                        <div className="flex flex-col gap-4">
                          <div className="flex items-start justify-between gap-3">
                            <FeaturedIcon theme="light" color="error" size="lg" icon={Power01} />
                            <Button
                              size="xs"
                              color="tertiary"
                              iconLeading={XClose}
                              aria-label="Close"
                              onPress={close}
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <h3 className="m-0 text-lg font-semibold text-primary">
                              Take the show off air?
                            </h3>
                            <p className="m-0 text-sm text-tertiary">
                              The audience will see black until you go live again.
                            </p>
                          </div>
                          <div className="grid grid-cols-2 gap-3 pt-2">
                            <Button size="lg" color="secondary" onPress={close}>
                              Cancel
                            </Button>
                            <Button size="lg" color="primary-destructive" onPress={close}>
                              Off air
                            </Button>
                          </div>
                        </div>
                      )}
                    </Dialog>
                  </Modal>
                </ModalOverlay>
              </DialogTrigger>

              <DialogTrigger>
                <Button size="md" color="secondary" iconLeading={Sliders04}>
                  Open standard modal
                </Button>
                <ModalOverlay isDismissable>
                  <Modal className="max-w-md">
                    <Dialog role="dialog" className="p-6">
                      {({ close }) => (
                        <div className="flex flex-col gap-4">
                          <div className="flex items-start justify-between gap-3">
                            <FeaturedIcon theme="light" color="brand" size="lg" icon={Sliders04} />
                            <Button
                              size="xs"
                              color="tertiary"
                              iconLeading={XClose}
                              aria-label="Close"
                              onPress={close}
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <h3 className="m-0 text-lg font-semibold text-primary">
                              Reset layout?
                            </h3>
                            <p className="m-0 text-sm text-tertiary">
                              Restore the default panel arrangement for this console window.
                            </p>
                          </div>
                          <div className="flex justify-end gap-3 pt-2">
                            <Button size="md" color="secondary" onPress={close}>
                              Cancel
                            </Button>
                            <Button size="md" color="primary" onPress={close}>
                              Reset
                            </Button>
                          </div>
                        </div>
                      )}
                    </Dialog>
                  </Modal>
                </ModalOverlay>
              </DialogTrigger>
            </div>
          </GallerySpecimen>
        </div>
      </div>
    </GallerySectionCard>
  )
}
