#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#include <stdbool.h>

bool quire_present(UIViewController *controller, const char *path, const char *value, uint8_t action) {
    while (controller.presentedViewController) controller = controller.presentedViewController;
    if (!controller.view.window) return false;
    NSString *text = [NSString stringWithUTF8String:value];
    NSURL *file = *path ? [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]] : nil;
    UIView *view = controller.view;
    CGRect anchor = CGRectMake(CGRectGetMidX(view.bounds), CGRectGetMidY(view.bounds), 1, 1);
    if (file && action == 2) {
        UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc] initForExportingURLs:@[file] asCopy:YES];
        [controller presentViewController:picker animated:YES completion:nil];
        return true;
    }
    if (file && action == 1) {
        UIDocumentInteractionController *document = [UIDocumentInteractionController interactionControllerWithURL:file];
        if ([document presentOpenInMenuFromRect:anchor inView:view animated:YES]) {
            static char documentKey;
            objc_setAssociatedObject(controller, &documentKey, document, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            return true;
        }
    }
    NSMutableArray *items = [NSMutableArray array];
    if (file) [items addObject:file];
    if (text.length) [items addObject:text];
    if (!items.count) return false;
    UIActivityViewController *sheet = [[UIActivityViewController alloc] initWithActivityItems:items applicationActivities:nil];
    sheet.popoverPresentationController.sourceView = view;
    sheet.popoverPresentationController.sourceRect = anchor;
    [controller presentViewController:sheet animated:YES completion:nil];
    return true;
}
