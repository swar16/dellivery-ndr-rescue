import type { Action, Language, Ndr } from '../types';
import { firstContact } from './policy';

// Keep all outbound wording local. Customer text and model output cannot make a promise.
const index = { en: 0, hinglish: 1, hi: 2, ta: 3 };
const copy = {
  formal: [
    'Greetings from Dellivery. We are contacting you about your order from',
    'Namaskar, Dellivery ki taraf se aapke order ke baare mein',
    'नमस्कार। डेलिवरी से आपके ऑर्डर के संबंध में संदेश',
    'வணக்கம். உங்கள் ஆர்டர் குறித்து டெல்லிவரியிலிருந்து ஒரு தகவல்',
  ],
  hello: [
    'Hi! This is Dellivery about your order from',
    'Namaste! Dellivery se aapka order',
    'नमस्ते! डेलिवरी की ओर से आपके ऑर्डर के बारे में संदेश',
    'வணக்கம்! டெல்லிவரியிலிருந்து உங்கள் ஆர்டர் பற்றிய செய்தி',
  ],
  missed: [
    'We couldn’t reach you at delivery.',
    'Delivery ke waqt aapse baat nahi ho paayi.',
    'डिलीवरी के समय आपसे संपर्क नहीं हो पाया।',
    'டெலிவரி நேரத்தில் உங்களைத் தொடர்புகொள்ள முடியவில்லை.',
  ],
  later: [
    'You requested a later delivery.',
    'Aapne baad mein delivery ke liye kaha tha.',
    'आपने बाद में डिलीवरी के लिए कहा था।',
    'வேறொரு நேரத்தில் டெலிவரி கேட்டிருந்தீர்கள்.',
  ],
  address: [
    'We couldn’t locate the address. Please share the house or flat number, street, city, landmark and 6-digit PIN.',
    'Pata nahi mila. Ghar ya flat number, gali, shehar, landmark aur 6 digit ka PIN bhejein.',
    'पता नहीं मिला। कृपया मकान या फ़्लैट नंबर, गली, शहर, नज़दीकी पहचान और 6 अंकों का पिनकोड भेजें।',
    'முகவரியைக் கண்டுபிடிக்க முடியவில்லை. வீட்டு எண், தெரு, நகரம், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க அஞ்சல் குறியீட்டை அனுப்பவும்.',
  ],
  cod: [
    'Cash wasn’t available at delivery. Would you like a prepaid link or a different delivery time?',
    'Delivery par cash nahi tha. Online payment link chahiye ya kisi aur waqt delivery?',
    'डिलीवरी के समय नकद उपलब्ध नहीं था। ऑनलाइन भुगतान का लिंक चाहिए या किसी और समय डिलीवरी?',
    'டெலிவரியின்போது பணம் தயாராக இல்லை. ஆன்லைன் கட்டண இணைப்பு வேண்டுமா அல்லது டெலிவரி நேரத்தை மாற்ற வேண்டுமா?',
  ],
  refused: [
    'The courier recorded a refusal. Would you still like delivery, or should we return the parcel?',
    'Courier ne refusal mark kiya hai. Delivery ab bhi chahiye ya parcel wapas bhejein?',
    'कूरियर के अनुसार पार्सल नहीं लिया गया। डिलीवरी चाहिए या पार्सल वापस भेजें?',
    'பார்சல் மறுக்கப்பட்டதாகப் பதிவு உள்ளது. மீண்டும் டெலிவரி செய்யலாமா அல்லது திருப்பி அனுப்பலாமா?',
  ],
  slot: [
    'Which day and slot work for you? Choose morning, afternoon or evening.',
    'Kis din aur kis waqt? Subah, dopahar ya shaam?',
    'किस दिन और किस समय डिलीवरी चाहिए? सुबह, दोपहर या शाम?',
    'எந்த நாள், எந்த நேரம் வசதியாக இருக்கும்? காலை, மதியம் அல்லது மாலை?',
  ],
  selectDay: [
    'Which day would you prefer?',
    'Kaunsa din theek rahega?',
    'कौन सा दिन ठीक रहेगा?',
    'எந்த நாள் வசதியாக இருக்கும்?',
  ],
  selectTime: [
    'Morning, afternoon or evening?',
    'Subah, dopahar ya shaam?',
    'सुबह, दोपहर या शाम?',
    'காலை, மதியம் அல்லது மாலை?',
  ],
  invalidDay: [
    'Please select today or one of the next three days, excluding Sunday.',
    'Aaj se agle 3 din tak, Sunday ke alawa, koi din chunein.',
    'आज से अगले 3 दिनों तक का कोई दिन चुनें। रविवार को डिलीवरी नहीं होती।',
    'இன்று முதல் அடுத்த மூன்று நாட்களுக்குள் ஞாயிறு தவிர ஒரு நாளைத் தேர்வு செய்யவும்.',
  ],
  reschedule: [
    'Please confirm delivery on',
    'Delivery confirm karein',
    'कृपया डिलीवरी की पुष्टि करें',
    'டெலிவரி நாளையும் நேரத்தையும் உறுதிப்படுத்தவும்',
  ],
  morning: ['morning', 'subah', 'सुबह', 'காலை'],
  afternoon: ['afternoon', 'dopahar', 'दोपहर', 'மதியம்'],
  evening: ['evening', 'shaam', 'शाम', 'மாலை'],
  line1: [
    'Please share your house or flat number and street.',
    'Ghar ya flat number aur gali ka naam bhejein.',
    'मकान या फ़्लैट नंबर और गली का नाम भेजें।',
    'வீட்டு எண் மற்றும் தெருவின் பெயரை அனுப்பவும்.',
  ],
  landmark: [
    'What landmark is nearby?',
    'Paas mein kaunsa landmark hai?',
    'पास की कोई पहचान बताएं।',
    'அருகில் என்ன அடையாளம் உள்ளது?',
  ],
  city: ['Which city?', 'Kaunsa shehar?', 'कौन सा शहर?', 'எந்த நகரம்?'],
  pincode: [
    'Please send a valid 6-digit PIN code.',
    'Sahi 6 digit ka PIN bhejein.',
    'कृपया 6 अंकों का सही पिनकोड भेजें।',
    'சரியான 6 இலக்க அஞ்சல் குறியீட்டை அனுப்பவும்.',
  ],
  unserved: [
    'We don’t deliver to that PIN. Please provide another serviceable address or ask for help.',
    'Is PIN par delivery nahi hai. Dusra pata bhejein ya team se madad maangein.',
    'इस पिनकोड पर डिलीवरी नहीं है। दूसरा पता भेजें या टीम से मदद माँगें।',
    'இந்த அஞ்சல் குறியீட்டிற்கு டெலிவரி இல்லை. வேறு முகவரியைப் பகிரவும் அல்லது உதவி கேட்கவும்.',
  ],
  confirmAddress: [
    'Please confirm this delivery address',
    'Is delivery address ko confirm karein',
    'कृपया इस पते की पुष्टि करें',
    'இந்த முகவரியை உறுதிப்படுத்தவும்',
  ],
  confirmPay: [
    'Switch this order to prepaid and request a payment link?',
    'Order prepaid karke payment link bhejein?',
    'क्या इस ऑर्डर को प्रीपेड कर के भुगतान का लिंक भेजें?',
    'ஆன்லைன் கட்டணத்திற்கு மாற்றி இணைப்பை அனுப்பலாமா?',
  ],
  confirmReturn: [
    'Should we return this parcel to the sender?',
    'Parcel sender ko wapas bhejein?',
    'क्या इस पार्सल को वापस भेज दें?',
    'பார்சலை அனுப்பியவருக்குத் திருப்பி அனுப்பலாமா?',
  ],
  confirm: [
    'Reply yes to confirm or tell me what to change.',
    'Confirm karne ke liye haan likhein ya badlav batayein.',
    'पुष्टि के लिए हाँ लिखें या बदलाव बताएं।',
    'உறுதிப்படுத்த ஆம் எனப் பதிலளிக்கவும் அல்லது மாற்றத்தைக் குறிப்பிடவும்.',
  ],
  clarify: [
    'I can help with this delivery. Would you like another slot, an address correction, a prepaid link or a return?',
    'Delivery mein kaise madad karein? Naya slot, pata badalna, online payment ya return?',
    'डिलीवरी में कैसे मदद करें? नया समय, पता बदलना, ऑनलाइन भुगतान या वापसी?',
    'டெலிவரிக்கு எப்படி உதவலாம்? புதிய நேரம், முகவரி மாற்றம், ஆன்லைன் கட்டணம் அல்லது திருப்பி அனுப்புதல்?',
  ],
  noPromise: [
    'I can’t promise a refund, discount or free delivery. Would you prefer another delivery attempt or a return?',
    'Refund, discount ya free delivery ka vaada nahi kar sakte. Delivery dobara chahiye ya return?',
    'रिफ़ंड, छूट या मुफ़्त डिलीवरी का वादा नहीं कर सकते। दोबारा डिलीवरी चाहिए या वापसी?',
    'பணத்தைத் திரும்பப் பெறுதல், தள்ளுபடி அல்லது இலவச டெலிவரிக்கு உறுதி தர முடியாது. மீண்டும் டெலிவரி வேண்டுமா அல்லது திருப்பி அனுப்பலாமா?',
  ],
  abuse: [
    'Sorry for the trouble. I’ll close this chat. Our support team can help if needed.',
    'Pareshani ke liye maaf karein. Chat yahin band karte hain. Zarurat ho toh support team se sampark karein.',
    'परेशानी के लिए क्षमा करें। यह चैट बंद कर रहे हैं। ज़रूरत हो तो सहायता टीम से संपर्क करें।',
    'சிரமத்திற்கு மன்னிக்கவும். இந்த உரையாடலை முடிக்கிறோம். உதவிக்கு எங்கள் குழுவைத் தொடர்புகொள்ளலாம்.',
  ],
  handoff: [
    'I’m passing this to our delivery team for help.',
    'Aapki request delivery team ko de rahe hain.',
    'मदद के लिए आपका अनुरोध डिलीवरी टीम को भेज रहे हैं।',
    'உதவிக்கு எங்கள் டெலிவரி குழுவிடம் அனுப்புகிறேன்.',
  ],
  pending: [
    'Your request is pending. Our team will verify it.',
    'Request pending hai. Team ise check karegi.',
    'आपका अनुरोध लंबित है। हमारी टीम जाँच करेगी।',
    'உங்கள் கோரிக்கை நிலுவையில் உள்ளது. எங்கள் குழு சரிபார்க்கும்.',
  ],
  reminder: [
    'Just a reminder about your missed delivery. Please reply if you’d like help.',
    'Aapki ruki hui delivery ka reminder hai. Madad ke liye reply karein.',
    'आपकी रुकी हुई डिलीवरी की याद दिला रहे हैं। मदद के लिए जवाब दें।',
    'தவறிய டெலிவரி குறித்த நினைவூட்டல். உதவி வேண்டுமெனில் பதிலளிக்கவும்.',
  ],
  reattempt: [
    'Your new delivery slot is scheduled. Thank you!',
    'Nayi delivery schedule ho gayi. Dhanyavaad!',
    'डिलीवरी का नया समय तय हो गया। धन्यवाद!',
    'புதிய டெலிவரி நேரம் பதிவு செய்யப்பட்டது. நன்றி!',
  ],
  updated: [
    'Your delivery address has been updated. Thank you!',
    'Delivery address update ho gaya. Dhanyavaad!',
    'डिलीवरी का पता बदल दिया गया है। धन्यवाद!',
    'டெலிவரி முகவரி மாற்றப்பட்டது. நன்றி!',
  ],
  rto: [
    'Return to sender confirmed. Thank you for letting us know.',
    'Parcel ki wapsi confirm ho gayi. Batane ke liye dhanyavaad.',
    'पार्सल की वापसी की पुष्टि हो गई। बताने के लिए धन्यवाद।',
    'பார்சல் திருப்பி அனுப்புவது உறுதி செய்யப்பட்டது. தகவலுக்கு நன்றி.',
  ],
  'payment-mode': [
    'Your order has been switched to prepaid.',
    'Order prepaid mein badal gaya hai.',
    'ऑर्डर प्रीपेड कर दिया गया है।',
    'ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது.',
  ],
  'opt-out': [
    'You’ve opted out. No further messages will be sent.',
    'Messages band kar diye hain. Ab aur message nahi aayega.',
    'संदेश बंद कर दिए हैं। अब और संदेश नहीं भेजे जाएँगे।',
    'செய்திகள் நிறுத்தப்பட்டன. இனி உங்களுக்குச் செய்திகள் அனுப்பப்படாது.',
  ],
};

export function say(lang: Language, key: keyof typeof copy): string {
  return copy[key][index[lang] ?? 0];
}

export function opening(ndr: Ndr) {
  const { lang, tone, handoff } = firstContact(ndr);
  const intro = tone === 'brief' ? 'Dellivery ·' : say(lang, tone === 'formal' ? 'formal' : 'hello');
  const greeting = intro + ' ' + ndr.brand + '\n';
  if (handoff) return greeting + say(lang, 'handoff');
  switch (ndr.reason_code) {
    case 'ADDRESS_ISSUE':
      return greeting + say(lang, 'address');
    case 'COD_NOT_READY':
      return greeting + say(lang, 'cod');
    case 'CUSTOMER_REFUSED':
      return greeting + say(lang, 'refused');
    default:
      const reason = ndr.reason_code === 'FUTURE_DELIVERY_REQUESTED' ? 'later' : 'missed';
      return greeting + say(lang, reason) + ' ' + say(lang, 'slot');
  }
}

export const reminder = (lang: Language) => say(lang, 'reminder');
export const pending = (lang: Language) => say(lang, 'pending');

export function receipt(lang: Language, kind: Action['kind'], link?: string) {
  const message = say(lang, kind === 'address' ? 'updated' : kind);
  return kind === 'payment-mode' && link && /^https:\/\/[^\s]+$/.test(link) ? message + '\n' + link : message;
}
