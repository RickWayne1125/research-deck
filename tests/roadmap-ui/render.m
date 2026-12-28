#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

static void waitSeconds(double seconds) {
    NSDate *end = [NSDate dateWithTimeIntervalSinceNow:seconds];
    while ([end timeIntervalSinceNow] > 0) [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode beforeDate:end];
}
static void check(BOOL ok, NSString *reason) {
    if (!ok) { fprintf(stderr, "FAILED %s\n", reason.UTF8String); exit(1); }
}
static id evaluate(WKWebView *web, NSString *code) {
    __block BOOL done = NO;
    __block id response;
    [web evaluateJavaScript:code completionHandler:^(id value, NSError *err) {
        check(!err,[NSString stringWithFormat:@"%@, %@", err, err.userInfo]);
        response=value;
        done=YES;
    }];
    for (int i=0; !done && i<300; i++) waitSeconds(0.02);
    check(done, @"evaluation timeout");
    return response;
}
static void capture(WKWebView *web, NSString *name) {
    __block BOOL done = NO;
    WKSnapshotConfiguration *cfg = [WKSnapshotConfiguration new];
    cfg.afterScreenUpdates = YES;
    [web takeSnapshotWithConfiguration:cfg completionHandler:^(NSImage *img, NSError *err) {
        check(img && !err, [NSString stringWithFormat:@"snapshot %@", err]);
        NSBitmapImageRep *rep=[NSBitmapImageRep imageRepWithData:img.TIFFRepresentation];
        NSData *png=[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        check([png writeToFile:[NSString stringWithFormat:@"./screens/%@.png",name] atomically:YES],@"write screenshot");
        printf("capture %s (%ld x %ld)\n", name.UTF8String, rep.pixelsWide, rep.pixelsHigh);
        done=YES;
    }];
    for (int i=0; !done && i<400; i++) waitSeconds(0.02);
    check(done,@"snapshot timeout");
}
int main() {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
        setbuf(stdout,NULL);
        NSArray *cases=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:@"./cases.json"] options:0 error:nil];
        check(cases.count>0,@"empty suite");
        for (NSDictionary *spec in cases) @autoreleasepool {
            NSString *tag = spec[@"name"];
            printf("case %s %d x %d\n",tag.UTF8String,[spec[@"width"] intValue],[spec[@"height"] intValue]);
            WKWebViewConfiguration *config = [WKWebViewConfiguration new];
            config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
            WKWebView *web=[[WKWebView alloc] initWithFrame:NSMakeRect(0,0,[spec[@"width"] intValue],[spec[@"height"] intValue]) configuration:config];
            NSString *html=[NSString stringWithContentsOfFile:[NSString stringWithFormat:@"./%@.html",tag] encoding:NSUTF8StringEncoding error:nil];
            check(html.length>0,@"missing html");
            [web loadHTMLString:html baseURL:nil];
            for (int i=0; web.loading && i<500; i++) waitSeconds(0.02);
            waitSeconds(0.4);
            for (NSDictionary *step in spec[@"steps"]) {
                printf("  %s ",[step[@"label"] UTF8String]);
                if (step[@"js"]) evaluate(web, [NSString stringWithFormat:@"(()=>{%@})()",step[@"js"]]);
                waitSeconds(0.10);
                NSString *result=evaluate(web, @"JSON.stringify(window.inspectPage ? inspectPage() : document.body.innerText.slice(0,300))");
                printf("%s\n",result.UTF8String);
                if (step[@"shot"]) capture(web,step[@"shot"]);
                if (step[@"verify"]) evaluate(web, [NSString stringWithFormat:@"(()=>{%@})()",step[@"verify"]]);
                evaluate(web, @"window.verifyPage()");
                printf("  PASS\n");
            }
            [web stopLoading];
            [web removeFromSuperview];
        }
        printf("All offline WebKit cases passed.\n");
    }
    return 0;
}
