#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#include <stdbool.h>

bool quire_present(UIViewController *controller, const char *value, bool file, uint8_t action) {
    while (controller.presentedViewController) controller = controller.presentedViewController;
    if (!controller.view.window) return false;
    NSString *text = [NSString stringWithUTF8String:value];
    id item = file ? (id)[NSURL fileURLWithPath:text] : text;
    UIView *view = controller.view;
    CGRect anchor = CGRectMake(CGRectGetMidX(view.bounds), CGRectGetMidY(view.bounds), 1, 1);
    if (action == 2) {
        UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc] initForExportingURLs:@[item] asCopy:YES];
        [controller presentViewController:picker animated:YES completion:nil];
        return true;
    }
    if (file && action == 1) {
        UIDocumentInteractionController *document = [UIDocumentInteractionController interactionControllerWithURL:item];
        if ([document presentOpenInMenuFromRect:anchor inView:view animated:YES]) {
            static char documentKey;
            objc_setAssociatedObject(controller, &documentKey, document, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            return true;
        }
    }
    UIActivityViewController *sheet = [[UIActivityViewController alloc] initWithActivityItems:@[item] applicationActivities:nil];
    sheet.popoverPresentationController.sourceView = view;
    sheet.popoverPresentationController.sourceRect = anchor;
    [controller presentViewController:sheet animated:YES completion:nil];
    return true;
}
