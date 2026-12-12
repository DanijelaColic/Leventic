import type { APIRoute } from 'astro';
import { supabaseAdmin } from '../../../lib/supabase';
import type { DbOrder } from '../../../lib/supabase';
import type { Order } from '../../../utils/orders';
import { verifyOrderAccessToken } from '../../../lib/orderAccess';
import { stripOrderPrefix } from '../../../utils/orderNumberFormat';

// Helper function to convert DbOrder to Order format
function convertDbOrderToOrder(dbOrder: DbOrder): Order {
  // Extract order number without ORD- prefix
  const orderNumber = dbOrder.order_number.replace(/^ORD-/, '');

  // Parse customer name into first and last name
  // Handle cases where name might be empty or have multiple spaces
  const nameParts = dbOrder.customer_name?.trim().split(/\s+/) || [];
  const firstName = nameParts[0] || '';
  const lastName = nameParts.slice(1).join(' ') || '';
  
  // Log for debugging
  console.log(`[API] Parsing customer name: "${dbOrder.customer_name}" -> firstName: "${firstName}", lastName: "${lastName}"`);

  // Convert items from DbOrder format to Order format
  const items = dbOrder.items.map((item) => ({
    product: {
      id: item.productId,
      name: item.productName,
      price: item.price,
      image: '', // We don't have image in DbOrder, will need to fetch or use placeholder
      unit: 'kom',
      emoji: '📦',
    },
    quantity: item.quantity,
    selectedWeight: item.variant,
  }));

  // Map status from DbOrder to Order format
  const statusMap: Record<string, Order['status']> = {
    pending: 'pending_payment',
    processing: 'processing',
    shipped: 'shipped',
    delivered: 'completed',
    cancelled: 'cancelled',
  };

  console.log(`[API] Converting DbOrder to Order format. order_number: ${dbOrder.order_number}, extracted orderNumber: ${orderNumber}`);

  return {
    id: orderNumber,
    orderNumber: orderNumber,
    customer: {
      firstName,
      lastName,
      email: dbOrder.customer_email,
      phone: dbOrder.customer_phone,
      address: dbOrder.customer_address,
      city: dbOrder.customer_city,
      postalCode: dbOrder.customer_postal_code,
      country: 'Hrvatska', // Default, could be stored in DB
    },
    items,
    subtotal: dbOrder.subtotal,
    shipping: dbOrder.shipping_cost,
    total: dbOrder.total,
    status: statusMap[dbOrder.status] || 'pending_payment',
    createdAt: dbOrder.created_at,
    paymentReference: orderNumber,
    deliveryMethod: dbOrder.notes?.includes('OSOBNO PREUZIMANJE') ? 'pickup' : 'delivery',
  };
}

function notFound(): Response {
  return new Response(JSON.stringify({ error: 'Order not found' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ params, url }) => {
  try {
    const orderId = params.orderId;
    const token = url.searchParams.get('t');

    if (!orderId) {
      return new Response(
        JSON.stringify({ error: 'Order ID is required' }),
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }

    // Broj narudžbe je predvidiv (datum + redni broj). Bez tajnog tokena ne vraćamo podatke.
    if (!verifyOrderAccessToken(orderId, token)) {
      return notFound();
    }

    // Try to find order by order_number (format: ORD-{orderNumber})
    let dbOrder: DbOrder | null = null;

    // First try with ORD- prefix
    const { data: orderData1, error: error1 } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('order_number', `ORD-${orderId}`)
      .single();

    if (!error1 && orderData1) {
      dbOrder = orderData1;
    } else {
      // Try without ORD- prefix
      const { data: orderData2, error: error2 } = await supabaseAdmin
        .from('orders')
        .select('*')
        .eq('order_number', orderId)
        .single();

      if (!error2 && orderData2) {
        dbOrder = orderData2;
      } else {
        // Try by UUID id
        const { data: orderData3, error: error3 } = await supabaseAdmin
          .from('orders')
          .select('*')
          .eq('id', orderId)
          .single();

        if (!error3 && orderData3) {
          dbOrder = orderData3;
        }
      }
    }

    if (!dbOrder) {
      return notFound();
    }

    // Token mora odgovarati stvarnom broju narudžbe, ne samo onome iz URL-a
    if (!verifyOrderAccessToken(stripOrderPrefix(dbOrder.order_number), token)) {
      return notFound();
    }

    // Convert DbOrder to Order format
    const order = convertDbOrderToOrder(dbOrder);

    return new Response(JSON.stringify(order), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error: any) {
    console.error('Error fetching order:', error);
    return new Response(
      JSON.stringify({
        error: 'Failed to fetch order',
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  }
};
