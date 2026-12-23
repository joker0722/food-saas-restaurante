self.addEventListener('push',event=>{
 const {title,body,path}=event.data.json();
 event.waitUntil(self.registration.showNotification(title,{body,data:path}));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const url=new URL(event.notification.data,self.location.origin);
 if(url.origin===self.location.origin)event.waitUntil(clients.openWindow(url.href));
});
