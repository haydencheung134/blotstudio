import type { FilesystemApi } from '../../shared/filesystemTypes'
import type { HistoryApi } from '../../shared/historyTypes'
import type { ImportApi } from '../../shared/importTypes'
import type { AcquisitionApi } from '../../shared/acquisitionTypes'
import type { StorageApi } from '../../shared/storageTypes'
import type { FileNavApi } from '../../shared/fileNavTypes'
import type { ImageSetApi } from '../../shared/imageSetTypes'
import type { ImagesApi } from '../../shared/imageTypes'
import type { AnnotationApi } from '../../shared/annotationTypes'
import type { AntibodyCatalogueApi } from '../../shared/antibodyTypes'
import type { AiAssistantApi } from '../../shared/aiAssistantTypes'
import type { AiSuggestionsApi } from '../../shared/aiSuggestionTypes'
import type { MwMarkApi } from '../../shared/mwMarkTypes'
import type { QuantificationApi } from '../../shared/quantificationTypes'
import type { CropBrowserApi, FigurePanelApi } from '../../shared/figurePanelTypes'
import type { ExportApi } from '../../shared/exportTypes'
import type { LibraryApi } from '../../shared/libraryTypes'
import type { ShapeIconsApi } from '../../shared/shapeIconTypes'
import type { SuggestionsApi } from '../../shared/suggestionTypes'
import type { LibrarySearchApi } from '../../shared/librarySearchTypes'
import type { EditTransferApi } from '../../shared/editTransferTypes'
import type { ReplaceImageApi } from '../../shared/replaceImageTypes'
import type { GalleryApi } from '../../shared/galleryTypes'
import type { PassportApi } from '../../shared/passport/passportApi'
import type { SigningApi } from '../../shared/openblot/signingApi'
import type { OpenBlotApi } from '../../shared/openblot/openBlotExportApi'
import type { ReviewPackageApi } from '../../shared/reviewPackageTypes'
import type { ShareApi } from '../../shared/shareTypes'
import type { TutorialApi } from '../../shared/libraryTypes'
import type { RestoreApi } from '../../shared/restoreTypes'
import type { OpenFilesApi } from '../../shared/openFilesQuestion'
import type { ShowLinkApi } from '../../shared/showLink'
import type { WelcomeApi } from '../../shared/welcomeGreetings'

declare global {
  interface Window {
    api: {
      filesystem: FilesystemApi
      history: HistoryApi
      import: ImportApi
      acquisition: AcquisitionApi
      storage: StorageApi
      appInfo: { version: () => Promise<string> }
      theme: { apply: (themeId: string) => Promise<{ type: 'dark' | 'light'; background: string; dark: boolean }> }
      fileNav: FileNavApi
      imageSet: ImageSetApi
      images: ImagesApi
      annotations: AnnotationApi
      antibodyCatalogue: AntibodyCatalogueApi
      aiAssistants: AiAssistantApi
      aiSuggestions: AiSuggestionsApi
      mwMarks: MwMarkApi
      quantification: QuantificationApi
      figurePanels: FigurePanelApi
      gallery: GalleryApi
      cropBrowser: CropBrowserApi
      export: ExportApi
      passport: PassportApi
      signing: SigningApi
      openblot: OpenBlotApi // Prompt 300
      reviewPackage: ReviewPackageApi
      share: ShareApi
      tutorial: TutorialApi
      openFiles: OpenFilesApi
      showLink: ShowLinkApi // Prompt 307 (FP-3)
      welcome: WelcomeApi // Prompt 317 (HM-2, WP-3)
      library: LibraryApi
      shapeIcons: ShapeIconsApi
      suggestions: SuggestionsApi
      librarySearch: LibrarySearchApi
      editTransfer: EditTransferApi
      replaceImage: ReplaceImageApi
      restore: RestoreApi
      getPathForFile: (file: File) => string
    }
  }
}

export {}
